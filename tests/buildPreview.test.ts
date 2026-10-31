import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingChunk, buildingParts } from '../src/render/buildingMesh';
import { siteGhost } from '../src/render/construction';
import type { Building } from '../src/world/buildings';
import { World } from '../src/world/world';

const top = (P: ArrayLike<number>) => { let t = 0; for (let i = 1; i < P.length; i += 3) t = Math.max(t, P[i]); return t; };
/** The ground span of a mesh along x and y (the mesh's z is -y). */
const span = (P: ArrayLike<number>) => {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < P.length; i += 3) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); z0 = Math.min(z0, P[i + 2]); z1 = Math.max(z1, P[i + 2]); }
  return { x0, x1, z0, z1 };
};

describe('the building preview', () => {
  const w = new World();
  w.addRoad(straight({ x: -800, y: 300 }, { x: 800, y: 300 }), 'avenue', 0);

  it('is drawn from the building in hand, not from a placed one that happens to share its id', () => {
    const house = w.planAt('house', { x: -300, y: 330 }, 3, true)!.b;
    w.place(house);
    for (const part of buildingParts(w.buildings.values()).values()) part.build(); // (the house's mesh is now cached)
    const tower: Building = { ...w.planAt('tower', { x: 300, y: 330 }, 3, true)!.b, id: house.id }; // (an online plan numbered like a server building)
    expect(top(buildingChunk(house).P)).toBeLessThan(20);
    expect(top(buildingChunk(tower).P)).toBeGreaterThan(40); // (the tower, not the cached house)
  });

  it('stands as tall as the finished building, over its footprint, with a crane above it', () => {
    const tower = w.planAt('tower', { x: 100, y: 330 }, 5, true)!.b, real = buildingChunk(tower), site = siteGhost(tower, real);
    expect(top(site.P)).toBeGreaterThan(top(real.P)); // (the crane)
    const r = span(real.P), s = span(site.P);
    expect(s.x0).toBeLessThanOrEqual(r.x1); expect(s.x1).toBeGreaterThanOrEqual(r.x0);
    expect(s.z0).toBeLessThanOrEqual(r.z1); expect(s.z1).toBeGreaterThanOrEqual(r.z0);
  });
});
