import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildingParts } from '../src/render/buildingMesh';
import { ChunkLayer } from '../src/render/chunks';
import { buildingLevel, DETAIL_DEFAULT, detailFactor, detailName, stepped, vehicleLevel } from '../src/render/detail';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

const tris = (l: ChunkLayer, visibleOnly = true) => {
  let n = 0;
  l.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (!visibleOnly || m.visible)) n += m.geometry.getAttribute('position').count / 3; });
  return n;
};

describe('zoomed-out detail', () => {
  it('the slider runs from four times sooner to twice as late, defaulting to low', () => {
    expect(detailFactor(0)).toBeCloseTo(0.25);
    expect(detailFactor(100)).toBeCloseTo(2);
    expect(detailFactor(200 / 3)).toBeCloseTo(1); // (the old fixed distances)
    expect(detailFactor(DETAIL_DEFAULT)).toBeLessThan(0.5);
    expect(detailName(DETAIL_DEFAULT)).toBe('Low');
    expect(detailFactor(Number.NaN)).toBeCloseTo(detailFactor(DETAIL_DEFAULT));
  });

  it('thins out step by step as the camera moves out, without flickering on a line', () => {
    expect([100, 500, 2000].map((z) => buildingLevel(z))).toEqual([0, 1, 2]);
    expect([100, 600, 2000, 5000].map((z) => vehicleLevel(z))).toEqual([0, 1, 2, 3]);
    // Just back across a line: the level holds until 10% past it.
    expect(stepped(440, [450, 1400], 1)).toBe(1);
    expect(stepped(400, [450, 1400], 1)).toBe(0);
    expect(stepped(460, [450, 1400], 0)).toBe(0);
    expect(stepped(500, [450, 1400], 0)).toBe(1);
  });

  it('buildings far out are drawn with a fraction of the triangles, and come back in full close up', () => {
    const w = new World();
    buildRegion(w);
    const layer = new ChunkLayer([{ material: new THREE.MeshBasicMaterial(), lod: true }]);
    layer.update(buildingParts(w.buildings.values()));
    const full = tris(layer);
    expect(full).toBeGreaterThan(1000);

    expect(layer.lod(1)).toBe(true);
    expect(tris(layer)).toBe(full); // (the full meshes stay up until the stand-ins are built)
    while (layer.pumpLod(Infinity));
    const boxes = tris(layer);
    expect(boxes).toBeLessThan(full * 0.6);

    layer.lod(2);
    while (layer.pumpLod(Infinity));
    expect(tris(layer)).toBeLessThan(boxes);

    layer.lod(0);
    expect(tris(layer)).toBe(full);
  });
});
