import { afterEach, describe, expect, it } from 'vitest';
import { windowWater } from '../src/online/windowWater';
import { cell, cellAt, cellsOver, PLANE, placement, windowAt } from '../src/world/plane';
import { COARSE, coarseBusy, coarseByFrames, coarseWater, pumpCoarse, refreshWater, setWaterSource, shiftWater, type WaterSource } from '../src/world/water';
import { setMapHalf } from '../src/config';

/** Water that is a plain sum of where a cell's point is, so what each point got can be told from outside. */
const plain = (id: number): WaterSource => {
  const sample = (x0: number, y0: number, step: number, nx: number, ny: number) => { const f = new Float32Array(nx * ny); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) f[j * nx + i] = id; void x0; void y0; void step; return f; };
  return { tile: () => id, grid: sample, patch: sample, beach: () => false };
};

describe('a window\'s water', () => {
  const a = cell(0, 0), b = cell(0, 1), w = windowAt({ x: a.x + PLANE / 2, y: a.y }), over = () => cellsOver(w).map((c) => ({ cell: c, m: placement(c, w), water: c.col === 0 ? plain(1) : c.col === 1 ? plain(2) : null }));
  it('asks each cell only about its own points, whichever side of the border they are on', () => {
    const src = windowWater(() => w, over), bx = placement(b, w).dx - b.half;
    const g = src.grid(bx - 100, 0, 8, 25, 2) as Float32Array;
    for (let i = 0; i < 25; i++) {
      const x = bx - 100 + i * 8, want = cellAt({ x: w.x + x / w.k, y: w.y }).col === 0 ? 1 : 2;
      expect(g[i]).toBe(want);
    }
  });
  it('calls a cell it knows nothing of land', () => {
    const none = () => cellsOver(w).map((c) => ({ cell: c, m: placement(c, w), water: null }));
    expect(windowWater(() => w, none).tile(0, 0)).toBe(-60);
  });
});

describe('the coarse water, by frames', () => {
  afterEach(() => { setMapHalf(5000); });
  it('holds land until worked out, never blocks, and carries on across a shift', () => {
    setMapHalf(1000);
    const src: WaterSource = { tile: () => 5, grid: (_x, _y, _s, nx, ny) => new Float32Array(nx * ny).fill(5), beach: () => false };
    coarseByFrames();
    setWaterSource(src);
    const c = coarseWater();
    expect(c.f[0]).toBe(-60);
    expect(coarseBusy()).toBe(true);
    while (coarseBusy()) pumpCoarse(1000);
    expect(coarseWater().f[0]).toBe(5);
    // A shift keeps what is there, and only what has come in is still to do.
    let asked = 0;
    const counting: WaterSource = { ...src, grid: (_x, _y, _s, nx, ny) => { asked += nx * ny; return new Float32Array(nx * ny).fill(9); } };
    setWaterSource(counting);
    coarseWater();
    while (coarseBusy()) pumpCoarse(1000);
    const n = coarseWater().n, all = n * n;
    asked = 0;
    shiftWater(512, 0);
    expect(coarseBusy()).toBe(true);
    while (coarseBusy()) pumpCoarse(1000);
    expect(asked).toBe((512 / COARSE) * n);
    expect(asked).toBeLessThan(all);
    // New water for a part: only that part.
    asked = 0;
    refreshWater({ x0: 0, x1: 128, y0: 0, y1: 128 });
    while (coarseBusy()) pumpCoarse(1000);
    expect(asked).toBeLessThan(all / 10);
  });
});
