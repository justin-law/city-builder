import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildingParts } from '../src/render/buildingMesh';
import { chunkCentre, ChunkLayer } from '../src/render/chunks';
import { ViewSender, viewMoved } from '../src/online/viewSend';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

const tris = (l: ChunkLayer) => {
  let n = 0;
  l.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.visible) n += m.geometry.getAttribute('position').count / 3; });
  return n;
};
const layer = (quick: boolean, shadows?: THREE.Group) => {
  const l = new ChunkLayer([{ material: new THREE.MeshBasicMaterial(), lod: true, ...(shadows ? { shadow: { group: shadows, make: (m: THREE.Mesh) => new THREE.Mesh(m.geometry) } } : {}) }]);
  l.quick = quick;
  return l;
};

describe('plain boxes first, full detail after', () => {
  const w = new World();
  buildRegion(w);

  it('every chunk shows its plain stand-in at once; the full meshes follow and take over close up', () => {
    const full = layer(false), quick = layer(true);
    full.update(buildingParts(w.buildings.values()));
    const parts = buildingParts(w.buildings.values());
    quick.update(parts);
    expect(quick.chunks).toBe(parts.size); // (every chunk has something up)
    expect(quick.plainChunks).toBe(parts.size);
    expect(tris(quick)).toBeGreaterThan(0);
    expect(tris(quick)).toBeLessThan(tris(full) * 0.6);
    while (quick.pumpDetail(Infinity));
    expect(quick.plainChunks).toBe(0);
    expect(tris(quick)).toBe(tris(full));
    expect(quick.group.children.length).toBe(full.group.children.length); // (the stand-ins have gone)
    // From further out they are made again, as for a chunk built in full.
    quick.lod(1);
    expect(quick.pumpLod(Infinity)).toBe(true);
    expect(tris(quick)).toBeLessThan(tris(full) * 0.6);
  });

  it('the full meshes come nearest the view first, and only close up', () => {
    const l = layer(true), parts = buildingParts(w.buildings.values());
    l.lod(1);
    l.update(parts);
    expect(l.pumpDetail(Infinity)).toBe(false); // (from further out the stand-ins are what is drawn)
    l.lod(0);
    const keys = [...parts.keys()], target = keys[keys.length - 1], c = chunkCentre(target);
    l.cull({ x0: c.x - 10, x1: c.x + 10, y0: c.y - 10, y1: c.y + 10 });
    // A tiny budget builds one chunk a call: the one under the view, though it came last.
    expect(l.pumpDetail(0)).toBe(true);
    expect(l.plainChunks).toBe(keys.length - 1);
    expect(l.isPlain(target)).toBe(false);
    expect(l.isPlain(keys[0])).toBe(true);
  });

  it('an edit to a drawn chunk is rebuilt in full at once close up; stale stand-ins are never detailed', () => {
    const l = layer(true), parts = buildingParts(w.buildings.values());
    l.update(parts);
    const n = l.plainChunks;
    const b = [...w.buildings.values()][0];
    w.removeBuilding(b.id);
    l.update(buildingParts(w.buildings.values()));
    expect(l.plainChunks).toBe(n - 1); // (the edited chunk came back in full)
    while (l.pumpDetail(Infinity));
    expect(l.plainChunks).toBe(0);
  });

  it('shadow twins follow whichever mesh is shown', () => {
    const shadows = new THREE.Group(), l = layer(true, shadows);
    l.update(buildingParts(w.buildings.values()));
    const twins = () => l.group.children.map((m) => m.userData.twin as THREE.Mesh);
    expect(twins().every((t, i) => t.visible === l.group.children[i].visible)).toBe(true);
    while (l.pumpDetail(Infinity));
    expect(twins().every((t, i) => t.visible === l.group.children[i].visible)).toBe(true);
    expect(twins().every((t) => t.visible)).toBe(true);
  });

  it('with a range (a phone), new chunks go up plain and are detailed in place', () => {
    const l = layer(true), parts = buildingParts(w.buildings.values());
    const c = chunkCentre([...parts.keys()][0]), box = { x0: c.x - 600, x1: c.x + 600, y0: c.y - 600, y1: c.y + 600 };
    l.frame(box, box, Infinity);
    l.update(parts); // (with a range, new chunks wait for frame)
    expect(l.chunks).toBe(0);
    l.frame(box, box, Infinity);
    const shown = l.chunks;
    expect(shown).toBeGreaterThan(0);
    expect(l.plainChunks).toBe(shown);
    while (l.pumpDetail(Infinity));
    expect(l.plainChunks).toBe(0);
    expect(l.chunks).toBe(shown);
  });
});

describe('telling the server what is in view', () => {
  const at = (x: number, y: number, r = 500) => ({ x0: x - r, x1: x + r, y0: y - r, y1: y + r });

  it('only a material move or zoom counts', () => {
    expect(viewMoved(null, at(0, 0))).toBe(true);
    expect(viewMoved(at(0, 0), at(10, 0))).toBe(false);
    expect(viewMoved(at(0, 0), at(100, 0))).toBe(true);
    expect(viewMoved(at(0, 0), at(0, 0, 400))).toBe(true); // (a zoom)
    expect(viewMoved({ x0: NaN, x1: NaN, y0: NaN, y1: NaN }, at(0, 0))).toBe(true); // (back from the background)
  });

  it('sends a move at once, at most once per gap, and where the camera stops in the end', () => {
    const sent: number[] = [];
    const s = new ViewSender((b) => sent.push((b.x0 + b.x1) / 2), 100);
    expect(s.moved(at(0, 0), 0)).toBe(true);
    expect(s.moved(at(0, 0), 150)).toBe(false); // (the same view: nothing)
    expect(s.moved(at(300, 0), 160)).toBe(true); // (moved: at once)
    expect(s.moved(at(600, 0), 200)).toBe(false); // (within the gap)
    expect(s.moved(at(900, 0), 270)).toBe(true); // (the next call sends where it is now)
    expect(s.moved(at(900, 0), 400)).toBe(false);
    s.send(at(900, 0), 410); // (the heartbeat always goes)
    expect(sent).toEqual([0, 300, 900, 900]);
  });
});
