import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { PORTAL_H } from '../src/net/bridges';
import { buildRoadGeometry, openRuns, type Sample } from '../src/render/roadMesh';
import { holeDepthFunc } from '../src/render/toon';
import { World } from '../src/world/world';

/**
 * Tunnel cuttings (render/roadMesh tunnelPortals): what a wide road brings with it down the cutting. A stroad's planted
 * median and its trees, and a road's sidewalks, stay out of the bore; trees stand on the road where it has sunk.
 */
const TRUNK = '#6b4a2e', MEDIAN = '#5d9e3c', SIDEWALK = '#d6d0c2';

/** A road on the ground, then 400 m of tunnel, then the ground again: a portal at each end. */
function tunnelWorld(type: 'street' | 'avenue' | 'stroad', lanes?: number) {
  const w = new World(), P = (x: number) => ({ x, y: 0 });
  const add = (a: number, b: number, level: number) => (lanes ? w.addRoad(straight(P(a), P(b)), type, level, 'auto', false, undefined, lanes) : w.addRoad(straight(P(a), P(b)), type, level));
  add(0, 120, 0); add(120, 520, -1); add(520, 640, 0);
  expect([...w.net.segs.values()].filter((s) => s.tunnel)).toHaveLength(1);
  const g = buildRoadGeometry(w.net.snapshot()) // (the mask comes from the cache);
  // The cuttings, from the mask that opens the ground over them: the bore runs between them.
  const mx = (g.userData.mask as THREE.BufferGeometry).getAttribute('position').array as Float32Array;
  const xs: number[] = [];
  for (let i = 0; i < mx.length; i += 3) xs.push(mx[i]);
  const west = xs.filter((x) => x < 320), east = xs.filter((x) => x > 320);
  expect(west.length && east.length).toBeTruthy();
  return { g, bore: [Math.max(...west), Math.min(...east)] as const };
}

/** Every vertex (x, height) drawn in this colour. */
function verts(g: THREE.BufferGeometry, hex: string): { x: number; y: number }[] {
  const c = new THREE.Color(hex), P = g.getAttribute('position').array as Float32Array, C = g.getAttribute('color').array as Float32Array, out: { x: number; y: number }[] = [];
  for (let i = 0; i < P.length; i += 3) if (Math.abs(C[i] - c.r) < 2e-3 && Math.abs(C[i + 1] - c.g) < 2e-3 && Math.abs(C[i + 2] - c.b) < 2e-3) out.push({ x: P[i], y: P[i + 1] });
  return out;
}

describe('tunnel cuttings', () => {
  it("keep a stroad's planted median and its trees out of the bore, the trees standing on the sunken road", () => {
    for (const lanes of [undefined, 5]) {
      const { g, bore } = tunnelWorld('stroad', lanes);
      const inBore = (v: { x: number }) => v.x > bore[0] + 0.5 && v.x < bore[1] - 0.5;
      const med = verts(g, MEDIAN), trunks = verts(g, TRUNK);
      expect(med.length).toBeGreaterThan(0);
      expect(trunks.length).toBeGreaterThan(0);
      expect(med.filter(inBore)).toEqual([]);
      expect(trunks.filter(inBore)).toEqual([]);
      // In a cutting the trunks go down with the road (they stood at ground height, floating over it).
      const cutting = trunks.filter((v) => (v.x > 120 && v.x < bore[0]) || (v.x > bore[1] && v.x < 520));
      expect(cutting.length).toBeGreaterThan(0);
      expect(Math.min(...cutting.map((v) => v.y))).toBeLessThan(-1);
      expect(Math.min(...trunks.map((v) => v.y))).toBeGreaterThan(-PORTAL_H + 2);
    }
  });

  it('end the sidewalks where the cutting begins (they ran through its walls and on into the bore)', () => {
    for (const type of ['street', 'avenue', 'stroad'] as const) {
      const walk = verts(tunnelWorld(type).g, SIDEWALK); // (the walls' coping is this colour too: it stands above the ground)
      expect(walk.length).toBeGreaterThan(0);
      expect(Math.min(...walk.map((v) => v.y))).toBeGreaterThan(-0.2);
    }
  });
});

describe('openRuns', () => {
  const S = (x: number, h: number): Sample => ({ x, y: 0, h, tx: 1, ty: 0 });
  it('splits at the floor, cut exactly where each stretch crosses it', () => {
    const runs = openRuns([S(0, 0), S(10, -2), S(20, -8), S(30, -8), S(40, -2), S(50, 0)], -4);
    expect(runs).toHaveLength(2);
    [0, 10, 40 / 3].forEach((x, i) => expect(runs[0][i].x).toBeCloseTo(x, 9));
    [110 / 3, 40, 50].forEach((x, i) => expect(runs[1][i].x).toBeCloseTo(x, 9));
    expect(runs[0][2].h).toBe(-4);
  });
  it('keeps a road that never goes below whole, and drops one that is all below', () => {
    expect(openRuns([S(0, 0), S(10, 1)], -1)).toHaveLength(1);
    expect(openRuns([S(0, -5), S(10, -5)], -1)).toEqual([]);
  });
});

describe('the cutting mask', () => {
  it('passes the depth test everywhere, reversed depth buffer or not (three.js flips Always to Never, and Never to Always)', () => {
    expect(holeDepthFunc(false)).toBe(THREE.AlwaysDepth);
    expect(holeDepthFunc(true)).toBe(THREE.NeverDepth);
  });
});
