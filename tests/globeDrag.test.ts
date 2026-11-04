import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { once } from '../src/globe/once';
import { altForHalfHeight, fromSphere, grabbed, groundUnder, radPerPixel, screenToGround, screenUp, toSphere, type Vec3 } from '../src/globe/globeMath';

/** The globe's own camera sums: where a point of the Earth comes out on a screen, for a pose and a heading. */
const W = 1400, H = 800, FOV = 40, ALT = 0.2;
function onScreen(point: Vec3, dir: Vec3, heading: number): { x: number; y: number } {
  const c = new THREE.PerspectiveCamera(FOV, W / H, 0.01, 100), d = 1 + ALT, up = screenUp(dir, heading);
  c.position.set(dir[0] * d, dir[1] * d, dir[2] * d);
  c.up.set(up[0], up[1], up[2]);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  c.updateProjectionMatrix();
  const v = new THREE.Vector3(point[0], point[1], point[2]).project(c);
  return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
}
/** A pointer dragged this far, as the view does it (turn, in globeView.ts). */
function dragged(at: { lat: number; lon: number }, dx: number, dy: number, heading: number) {
  const g = screenToGround(-dx, -dy, radPerPixel(ALT, FOV, H), heading), RAD = Math.PI / 180;
  return { lat: at.lat + g.north / RAD, lon: at.lon + g.east / RAD / Math.cos(at.lat * RAD) };
}

describe('dragging the globe at any heading', () => {
  const at = { lat: 28, lon: -81 };
  for (const deg of [0, 45, 90, 135, 180, 270, -60]) {
    for (const [dx, dy] of [[60, 0], [-60, 0], [0, 60], [0, -60], [40, -30]]) {
      it(`the ground stays under the pointer: ${deg} degrees, (${dx}, ${dy})`, () => {
        const h = deg * (Math.PI / 180), ground = toSphere(at), to = toSphere(dragged(at, dx, dy, h));
        // (the point that was in the middle of the screen, seen from the new pose)
        const s = onScreen(ground, to, h);
        expect(Math.abs(s.x - (W / 2 + dx))).toBeLessThan(6);
        expect(Math.abs(s.y - (H / 2 + dy))).toBeLessThan(6);
      });
    }
  }
  it('has north up on screen at heading 0, and east up at 90', () => {
    const c = toSphere(at), north = toSphere({ lat: at.lat + 1, lon: at.lon }), east = toSphere({ lat: at.lat, lon: at.lon + 1 });
    expect(onScreen(north, c, 0).y).toBeLessThan(H / 2 - 20);
    expect(onScreen(east, c, Math.PI / 2).y).toBeLessThan(H / 2 - 20);
    expect(Math.abs(onScreen(north, c, Math.PI / 2).x - (W / 2 - (H / 2 - onScreen(north, c, 0).y)))).toBeLessThan(6);
  });
  it('keeps its middle where it is with no drag', () => {
    expect(fromSphere(toSphere(dragged(at, 0, 0, 1))).lat).toBeCloseTo(at.lat, 6);
  });
});

/** Holding a point of the Earth, as the view does it (bring, in globeView.ts). */
function hold(ground: Vec3, sx: number, sy: number, from: Vec3, alt: number, heading: number, w = 390, h = 844): Vec3 {
  let dir = from;
  for (let i = 0; i < 3; i++) { const at = groundUnder(sx, sy, w, h, dir, alt, heading, FOV); if (!at) break; dir = grabbed(dir, at, ground); }
  return dir;
}
function screenAt(point: Vec3, dir: Vec3, alt: number, heading: number, w = 390, h = 844) {
  const c = new THREE.PerspectiveCamera(FOV, w / h, 0.001, 100), d = 1 + alt, up = screenUp(dir, heading);
  c.position.set(dir[0] * d, dir[1] * d, dir[2] * d);
  c.up.set(up[0], up[1], up[2]);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  c.updateProjectionMatrix();
  const v = new THREE.Vector3(point[0], point[1], point[2]).project(c);
  return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
}

describe('holding the ground with fingers, on a phone with the whole Earth on it', () => {
  const dir = toSphere({ lat: 28, lon: -81 }), ALT_OUT = 6.5;
  it('knows what is under a finger, and that nothing is past the edge of the disc', () => {
    const middle = groundUnder(195, 422, 390, 844, dir, ALT_OUT, 0, FOV)!;
    expect(Math.hypot(middle[0] - dir[0], middle[1] - dir[1], middle[2] - dir[2])).toBeLessThan(1e-6);
    // (the disc is about 160 pixels in radius: a thumb low on the screen is on nothing)
    expect(groundUnder(195, 780, 390, 844, dir, ALT_OUT, 0, FOV)).toBeNull();
    expect(groundUnder(195, 500, 390, 844, dir, ALT_OUT, 0, FOV)).not.toBeNull();
  });
  for (const deg of [0, 45, 90, 180, -60]) {
    it(`pinching in near the edge of the disc keeps the place under the fingers: ${deg} degrees`, () => {
      const h = deg * (Math.PI / 180), sx = 195 + 60, sy = 422 + 90, ground = groundUnder(sx, sy, 390, 844, dir, ALT_OUT, h, FOV)!;
      let d = dir;
      for (const alt of [4, 2, 1, 0.5, 0.2, 0.08, 0.033]) {
        d = hold(ground, sx, sy, d, alt, h);
        const s = screenAt(ground, d, alt, h);
        expect(Math.abs(s.x - sx)).toBeLessThan(3);
        expect(Math.abs(s.y - sy)).toBeLessThan(3);
      }
    });
    it(`one finger dragged across the disc keeps hold of the ground: ${deg} degrees`, () => {
      const h = deg * (Math.PI / 180), ground = groundUnder(195, 400, 390, 844, dir, ALT_OUT, h, FOV)!;
      let d = dir;
      for (let i = 1; i <= 8; i++) {
        const sx = 195 + i * 10, sy = 400 + i * 8;
        d = hold(ground, sx, sy, d, ALT_OUT, h);
        const s = screenAt(ground, d, ALT_OUT, h);
        expect(Math.abs(s.x - sx)).toBeLessThan(3);
        expect(Math.abs(s.y - sy)).toBeLessThan(3);
      }
    });
  }
  it('never ends up at nowhere: a pinch with nothing to hold leaves the middle where it was', () => {
    expect(groundUnder(10, 10, 390, 844, dir, ALT_OUT, 0, FOV)).toBeNull();
    expect(grabbed(dir, dir, dir)).toEqual(dir);
    const after = fromSphere(hold(groundUnder(195, 422, 390, 844, dir, ALT_OUT, 0, FOV)!, 195, 422, dir, 0.033, 0));
    expect(after.lat).toBeCloseTo(28, 3);
    expect(after.lon).toBeCloseTo(-81, 3);
  });
  it('twisting: the ground goes round with the fingers', () => {
    // (fingers going clockwise by a quarter turn take heading from 0 to minus a quarter: what was east of the middle comes out below it)
    const east = toSphere({ lat: 28, lon: -80 }), before = screenAt(east, dir, 0.1, 0), after = screenAt(east, dir, 0.1, -Math.PI / 2);
    expect(before.x).toBeGreaterThan(195 + 5);
    expect(Math.abs(after.x - 195)).toBeLessThan(3);
    expect(after.y).toBeGreaterThan(422 + 5);
  });
});

describe('opening the globe', () => {
  it('makes one, however many ask while its code is on its way', async () => {
    let made = 0, ready: () => void = () => {};
    const gate = new Promise<void>((r) => { ready = r; }), get = once(async () => { await gate; return ++made; });
    const asked = [get(), get(), get(), get()];
    ready();
    expect(await Promise.all(asked)).toEqual([1, 1, 1, 1]);
    expect(await get()).toBe(1);
    expect(made).toBe(1);
  });
  it('tries again if it could not be made', async () => {
    let tries = 0;
    const get = once(async () => { if (++tries === 1) throw new Error('offline'); return tries; });
    await expect(get()).rejects.toThrow('offline');
    expect(await get()).toBe(2);
  });
});

describe('the scale at the handover', () => {
  it('has the ground at the top of the screen as far off as the map has it', () => {
    for (const half of [72750, 75000]) {
      const dir = toSphere({ lat: 40.7, lon: -74 }), alt = altForHalfHeight(half, FOV), top = groundUnder(700, 0, 1400, 800, dir, alt, 0, FOV)!;
      const angle = Math.acos(top[0] * dir[0] + top[1] * dir[1] + top[2] * dir[2]), metres = angle * 6371008.8;
      expect(Math.abs(metres / half - 1)).toBeLessThan(0.01);
    }
  });
  it('has the middle of the screen right under the camera, at any heading', () => {
    const dir = toSphere({ lat: 27.5, lon: -80 }), alt = altForHalfHeight(72750, FOV);
    for (const h of [0, 1, 2, -2.5]) {
      const m = groundUnder(700, 400, 1400, 800, dir, alt, h, FOV)!;
      expect(Math.hypot(m[0] - dir[0], m[1] - dir[1], m[2] - dir[2])).toBeLessThan(1e-6);
    }
  });
});
