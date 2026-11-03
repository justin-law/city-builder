import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingParts } from '../src/render/buildingMesh';
import { CHUNK, chunkCentre, chunkOf, ChunkLayer } from '../src/render/chunks';
import { roadParts } from '../src/render/roadMesh';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

const sigs = (m: Map<number, { sig: number }>) => new Map([...m].map(([k, p]) => [k, p.sig]));
const changed = (a: Map<number, number>, b: Map<number, number>) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));

describe('chunked scenery', () => {
  it('an edit changes only the chunks it touches', () => {
    const w = new World();
    buildRegion(w);
    const roads0 = sigs(roadParts(w.net.snapshot())), lots0 = sigs(buildingParts(w.buildings.values()));
    expect(roads0.size).toBeGreaterThan(20);
    expect(lots0.size).toBeGreaterThan(5);
    // Unchanged world: identical signatures.
    expect(changed(roads0, sigs(roadParts(w.net.snapshot())))).toEqual([]);

    // A short street far from everything: one new road chunk, no lot chunk.
    w.addRoad(straight({ x: 3100, y: 3050 }, { x: 3200, y: 3050 }), 'street', 0);
    const roads1 = sigs(roadParts(w.net.snapshot()));
    expect(changed(roads0, roads1)).toEqual([chunkOf(3150, 3050)]);
    expect(changed(lots0, sigs(buildingParts(w.buildings.values())))).toEqual([]);

    // Knock down one building: its chunk alone.
    const b = [...w.buildings.values()][0];
    w.removeBuilding(b.id);
    expect(changed(lots0, sigs(buildingParts(w.buildings.values())))).toEqual([chunkOf(b.ox + b.vx * b.d / 2, b.oy + b.vy * b.d / 2)]);
    expect(changed(roads1, sigs(roadParts(w.net.snapshot())))).toEqual([]);
  });

  it('builds a surface for every road chunk, and markings where there are lane lines', () => {
    const w = new World();
    w.addRoad(straight({ x: -3900, y: 3100 }, { x: -2100, y: 3100 }), 'avenue', 0);
    const parts = roadParts(w.net.snapshot());
    let surface = 0, marks = 0;
    for (const p of parts.values()) { const [g, m] = p.build(); surface += g.getAttribute('position').count; marks += m.getAttribute('position')?.count ?? 0; }
    expect(surface).toBeGreaterThan(100);
    expect(marks).toBeGreaterThan(10);
  });

  it('Low graphics keeps the lane lines close up but leaves the shadows out; from far away both go', () => {
    const w = new World();
    w.addRoad(straight({ x: -3900, y: 3100 }, { x: -2100, y: 3100 }), 'avenue', 0);
    const shadows = new THREE.Group();
    const layer = new ChunkLayer([
      { material: new THREE.MeshBasicMaterial(), shadow: { group: shadows, make: (m) => new THREE.Mesh(m.geometry) } },
      { material: new THREE.MeshBasicMaterial(), nearOnly: true },
      { material: new THREE.MeshBasicMaterial() },
    ]);
    layer.update(roadParts(w.net.snapshot()));
    const markings = () => layer.group.children.filter((m) => m.userData.slot === 1 && (m as THREE.Mesh).geometry.getAttribute('position')?.count);
    expect(markings().length).toBeGreaterThan(0);
    expect(layer.far(false, true)).toBe(true); // Low, close up
    expect(markings().every((m) => m.visible)).toBe(true);
    expect(shadows.visible).toBe(false);
    expect(layer.far(true, true)).toBe(true); // far away
    expect(markings().some((m) => m.visible)).toBe(false);
    expect(layer.far(false)).toBe(true); // High, close up
    expect(markings().every((m) => m.visible)).toBe(true);
    expect(shadows.visible).toBe(true);
    expect(layer.far(false)).toBe(false);
  });

  it('with a range (a phone), builds only round the view, nearest first, and lets go of what it leaves behind', () => {
    const w = new World();
    buildRegion(w);
    const parts = roadParts(w.net.snapshot());
    const all = new ChunkLayer([{ material: new THREE.MeshBasicMaterial() }]);
    all.update(parts);
    expect(all.chunks).toBe(parts.size); // (no range: every chunk, at once, as before)

    const near = new ChunkLayer([{ material: new THREE.MeshBasicMaterial() }]);
    const box = (x: number, y: number, r: number) => ({ x0: x - r, x1: x + r, y0: y - r, y1: y + r });
    const forgotten: number[] = [];
    const watched = new Map([...parts].map(([k, p]) => [k, { ...p, forget: () => { forgotten.push(k); p.forget?.(); } }]));
    near.frame(box(-500, 0, 600), box(-500, 0, 1200), 0); // (before the world arrives: nothing is built yet)
    expect(near.update(watched)).toBe(0);
    // A frame with no time to spare still builds one chunk: the one nearest the middle.
    near.frame(box(-500, 0, 600), box(-500, 0, 1200), -1);
    expect(near.chunks).toBe(1);
    const inView = [...parts.keys()].filter((k) => { const c = chunkCentre(k); return Math.abs(c.x + 500) < 600 + CHUNK / 2 && Math.abs(c.y) < 600 + CHUNK / 2; });
    while (near.frame(box(-500, 0, 600), box(-500, 0, 1200), 1000) && near.chunks < inView.length);
    expect(near.chunks).toBe(inView.length);
    expect(near.chunks).toBeLessThan(parts.size / 3);
    // Each chunk is built from the same triangles as without a range.
    const count = (l: ChunkLayer) => { let n = 0; l.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) n += (o as THREE.Mesh).geometry.getAttribute('position').count; }); return n; };
    const ref = new ChunkLayer([{ material: new THREE.MeshBasicMaterial() }]);
    ref.update(new Map(inView.map((k) => [k, parts.get(k)!])));
    expect(count(near)).toBe(count(ref));
    // Look 4 km away: the chunks left behind are let go (and their pieces forgotten), the new ones built.
    near.frame(box(3500, 0, 600), box(3500, 0, 1200), 1000);
    expect(forgotten.length).toBeGreaterThanOrEqual(inView.length);
    for (const k of inView) expect(forgotten).toContain(k);
    expect(near.pending).toBe(parts.size - near.chunks);
  });

  it('a road chunk built again after its pieces were forgotten comes out the same', () => {
    const w = new World();
    buildRegion(w);
    for (const p of [...roadParts(w.net.snapshot()).values()].slice(0, 40)) {
      const before = p.build().map((g) => Array.from(g.getAttribute('position')?.array ?? []));
      p.forget!();
      const after = p.build().map((g) => Array.from(g.getAttribute('position')?.array ?? []));
      expect(after).toEqual(before);
    }
  });
});
