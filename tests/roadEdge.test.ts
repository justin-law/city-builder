import { describe, expect, it } from 'vitest';
import { EDGE_PX, EDGE_RAMP, EDGE_SPEED, edgeVelocity, mapFrame, pieceEnd, roadPieces, type Frame } from '../src/input/roadEdge';
import { cubicLength, straight } from '../src/net/geometry';

/** Drawing a road with a finger past the edge of a phone's screen (input/roadEdge.ts). */
describe('a finger near the edge of the map', () => {
  const f: Frame = { left: 0, top: 60, right: 390, bottom: 500 };

  it('leaves the map still away from the edges', () => {
    expect(edgeVelocity(195, 280, f)).toEqual({ vx: 0, vy: 0 });
    expect(edgeVelocity(f.right - EDGE_PX - 1, f.bottom - EDGE_PX - 1, f)).toEqual({ vx: 0, vy: 0 });
  });

  it('scrolls toward the edge it is near, faster the closer it gets', () => {
    const near = edgeVelocity(f.right - 30, 280, f), nearer = edgeVelocity(f.right - 5, 280, f);
    expect(near.vx).toBeGreaterThan(0);
    expect(nearer.vx).toBeGreaterThan(near.vx);
    expect(near.vy).toBe(0);
    expect(edgeVelocity(5, 280, f).vx).toBeLessThan(0);
    expect(edgeVelocity(195, f.top + 5, f).vy).toBeLessThan(0);
    expect(edgeVelocity(195, f.bottom - 5, f).vy).toBeGreaterThan(0);
  });

  it('goes full speed at the edge and past it, over the bars', () => {
    expect(edgeVelocity(195, f.bottom, f).vy).toBeCloseTo(EDGE_SPEED);
    expect(edgeVelocity(195, f.bottom + 80, f).vy).toBeCloseTo(EDGE_SPEED);
  });

  it('works up to speed, so a road begun near an edge does not run off', () => {
    expect(edgeVelocity(195, f.bottom, f, 0).vy).toBe(0);
    expect(edgeVelocity(195, f.bottom, f, EDGE_RAMP / 2).vy).toBeCloseTo(EDGE_SPEED / 2);
  });

  it('scrolls both ways in a corner', () => {
    const v = edgeVelocity(f.right - 2, f.top + 2, f);
    expect(v.vx).toBeGreaterThan(0);
    expect(v.vy).toBeLessThan(0);
  });
});

describe('the map the interface leaves showing', () => {
  const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, right: 390, bottom: 664, width: 390, height: 664 }) } as unknown as HTMLElement;
  const bar = {} as Element;

  it('stops short of a search bar on top and a toolbar along the bottom', () => {
    const fr = mapFrame(canvas, (_, y) => (y < 60 || y > 505 ? bar : (canvas as unknown as Element)));
    expect(fr.top).toBeGreaterThanOrEqual(60);
    expect(fr.top).toBeLessThan(66);
    expect(fr.bottom).toBeLessThanOrEqual(505);
    expect(fr.bottom).toBeGreaterThan(499);
    expect(fr.left).toBe(0);
    expect(fr.right).toBe(390);
  });

  it('falls back to the whole canvas when a sheet covers most of it', () => {
    const fr = mapFrame(canvas, (_, y) => (y < 300 || y > 340 ? bar : (canvas as unknown as Element)));
    expect(fr).toEqual({ left: 0, top: 0, right: 390, bottom: 664 });
  });
});

describe('a long stroke in the shared world', () => {
  it('is one road while it is short enough', () => {
    expect(pieceEnd({ x: 0, y: 0 }, { x: 300, y: 0 }, 400)).toBeNull();
    expect(pieceEnd({ x: 0, y: 0 }, { x: 0, y: 379 }, 400)).toBeNull();
  });

  it('ends a piece a little short of the limit, along the way the finger went', () => {
    const e = pieceEnd({ x: 100, y: 100 }, { x: 100 + 300, y: 100 + 400 }, 400)!;
    expect(Math.hypot(e.x - 100, e.y - 100)).toBeCloseTo(360);
    expect((e.x - 100) / (e.y - 100)).toBeCloseTo(300 / 400);
  });
});

describe('a road longer than the server builds at once', () => {
  it('goes as one piece when it is short enough', () => {
    expect(roadPieces(straight({ x: 0, y: 0 }, { x: 350, y: 0 }), 400)).toHaveLength(1);
  });

  it('goes as pieces under the limit, end to end, for a long straight or curved road', () => {
    for (const c of [straight({ x: 0, y: 0 }, { x: 1700, y: 300 }), { p0: { x: 0, y: 0 }, p1: { x: 800, y: 0 }, p2: { x: 1200, y: 400 }, p3: { x: 1200, y: 1200 } }]) {
      const ps = roadPieces(c, 400), total = cubicLength(c);
      expect(ps.length).toBeGreaterThan(1);
      for (const q of ps) expect(cubicLength(q)).toBeLessThan(400);
      expect(ps[0].p0).toEqual(c.p0);
      expect(ps.at(-1)!.p3).toEqual(c.p3);
      for (let i = 1; i < ps.length; i++) expect(Math.hypot(ps[i].p0.x - ps[i - 1].p3.x, ps[i].p0.y - ps[i - 1].p3.y)).toBeLessThan(1e-6);
      expect(ps.reduce((s, q) => s + cubicLength(q), 0)).toBeCloseTo(total, 0);
    }
  });
});
