import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingChunk, buildingParts } from '../src/render/buildingMesh';
import { CHUNK, ChunkLayer } from '../src/render/chunks';
import { planBuilding, type Building } from '../src/world/buildings';
import { World } from '../src/world/world';

/**
 * Apartment blocks went missing as Justin zoomed in and out on the plane (23 November). Each building's mesh is cached by id,
 * and when the window moves on every building comes again as a new object with the same id at numbers moved by whole chunks
 * (the chunks drawn are only moved: ChunkLayer.shift). The next rebuild of a chunk (zooming back in, the plain stand-in giving
 * way to the full mesh) took the old triangles, at the old numbers: drawn kilometres off, gone from where they stand.
 */
const J = { x: 2200, y: 3000 };
/** A street along x through J, and a second leaving it at J at 35 degrees, into +y: a wedge between them. */
function fork(): World {
  const w = new World();
  w.addRoad(straight({ x: J.x - 400, y: J.y }, { x: J.x + 400, y: J.y }), 'street', 0);
  const r = (35 * Math.PI) / 180;
  w.addRoad(straight(J, { x: J.x + 400 * Math.cos(r), y: J.y + 400 * Math.sin(r) }), 'street', 0);
  w.commit();
  return w;
}
/** The same building, as it comes again after the window has moved on by (dx, dy): a new object, the same id. */
const moved = (b: Building, dx: number, dy: number): Building => ({ ...b, ox: b.ox - dx, oy: b.oy - dy, ...(b.access ? { access: { ...b.access } } : {}) });

/** Points (three.js space, moved by `at`) standing over b's lot, above the ground floor (so its own walls and roofs, not the paving). */
function over(P: ArrayLike<number>, b: Building, at = { x: 0, z: 0 }): number {
  let n = 0;
  for (let i = 0; i < P.length; i += 3) {
    if (P[i + 1] < 3) continue;
    const x = P[i] + at.x - b.ox, y = -(P[i + 2] + at.z) - b.oy, u = x * b.ux + y * b.uy, v = x * b.vx + y * b.vy;
    if (Math.abs(u) <= b.w / 2 + 0.5 && v >= -0.5 && v <= b.d + 0.5) n++;
  }
  return n;
}
/** Points of the meshes drawn standing over b's lot. */
function drawnOver(layer: ChunkLayer, b: Building): number {
  let n = 0;
  layer.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.visible) n += over(m.geometry.getAttribute('position').array, b, m.position);
  });
  return n;
}

describe('building meshes cached by id', () => {
  it('are not drawn at the old place after the window moves on, zooming out and back in (wedge-lot and ordinary apartments)', () => {
    const w = fork(), main = [...w.net.segs.values()][0];
    const wedge = w.planAt('apartments', { x: J.x + 30 / Math.tan((35 * Math.PI) / 180) + 14, y: J.y + 20 }, 7, true)!.b;
    expect(wedge.blocks.some((k) => k.taper)).toBe(true); // (a flatiron: Justin's first guess was the odd shapes)
    const plain = planBuilding(w.net, 'apartments', main, 0.4, 1, 11);
    const house = planBuilding(w.net, 'house', main, 0.42, -1, 12);
    const apartments = [wedge, plain];
    const layer = new ChunkLayer([{ material: new THREE.MeshBasicMaterial(), lod: true }]);
    layer.quick = true;
    // Close up: the full meshes (cached).
    layer.update(buildingParts(apartments));
    layer.pumpDetail(Infinity);
    for (const b of apartments) expect(drawnOver(layer, b)).toBeGreaterThan(0);
    // The window moves on: what is drawn moves with it, and the buildings come again at their new numbers.
    const dx = 2 * CHUNK, dy = -CHUNK;
    layer.shift(dx, dy);
    const after = apartments.map((b) => moved(b, dx, dy));
    layer.update(buildingParts(after));
    for (const b of after) expect(drawnOver(layer, b)).toBeGreaterThan(0);
    // Zoomed out, a house goes up beside them (their chunk is put up again as plain boxes), then back in: the full meshes again.
    layer.lod(1);
    layer.pumpLod(Infinity);
    layer.update(buildingParts([...after, moved(house, dx, dy)]));
    layer.pumpLod(Infinity);
    for (const b of after) expect(drawnOver(layer, b), `zoomed out, ${b.id}`).toBeGreaterThan(0);
    layer.lod(0);
    layer.pumpDetail(Infinity);
    for (const b of after) expect(drawnOver(layer, b), `back in, ${b.id}`).toBeGreaterThan(0);
  });

  it('gives a building with the id of another its own mesh (a plan, or one laid out again)', () => {
    const w = fork(), main = [...w.net.segs.values()][0];
    const b = planBuilding(w.net, 'apartments', main, 0.4, 1, 11);
    buildingParts([b]).values().next().value!.build();
    const again = moved(b, CHUNK, 0), P = buildingChunk(again).P;
    expect(over(P, again)).toBeGreaterThan(0);
    expect(over(P, b)).toBe(0);
    expect(buildingChunk(b)).toBe(buildingChunk(b)); // (the building itself still has its cached mesh)
  });
});
