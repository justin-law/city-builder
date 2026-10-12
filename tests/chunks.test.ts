import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingParts } from '../src/render/buildingMesh';
import { chunkOf } from '../src/render/chunks';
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
    w.addRoad(straight({ x: 3050, y: 3050 }, { x: 3150, y: 3050 }), 'street', 0);
    const roads1 = sigs(roadParts(w.net.snapshot()));
    expect(changed(roads0, roads1)).toEqual([chunkOf(3100, 3050)]);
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
});
