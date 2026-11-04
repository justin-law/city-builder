import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { fromSphere, radPerPixel, screenToGround, screenUp, toSphere, type Vec3 } from '../src/globe/globeMath';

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
