import { describe, expect, it } from 'vitest';
import type { CellEntry, Overviews } from '../src/lowres/farRoads';
import { boxOf, RealMap } from '../src/lowres/realLook';
import { cellOf, cellId, windowAt, type PlaneWindow } from '../src/world/plane';

// South Tarawa: a cell that is nearly all sea, with a picture of its survey. From far off the picture draws its water and the tiles leave theirs
// out under it. Zoomed back in, the picture isn't drawn, but the tiles went on leaving their water out: the atoll's cell was a square of grass.
const tarawa = cellOf({ lat: 1.35, lon: 173.0 });
const entry: CellEntry = { id: cellId(tarawa), cell: tarawa, rev: 'r', real: 'p', built: true, city: null };
const store = { cells: () => [entry], picture: async () => ({ width: 16, height: 16 }) as unknown as ImageBitmap } as unknown as Overviews;
const settle = () => new Promise((r) => setTimeout(r, 0));

/** The view, in the window's metres, around a point of the plane. */
const around = (w: PlaneWindow, x: number, y: number, half: number) => {
  const cx = (x - w.x) * w.k, cy = (y - w.y) * w.k;
  return { x0: cx - half, x1: cx + half, y0: cy - half, y1: cy + half };
};

describe('the tiles leave out their water only under a picture being drawn', () => {
  it('gives it back when the map zooms in from far off', async () => {
    const real = new RealMap(store, { uHaze: { value: 0.2 } });
    let boxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
    real.onBoxes = (b) => { boxes = b; };
    const w = windowAt({ x: tarawa.x, y: tarawa.y }), far = around(w, tarawa.x, tarawa.y, 60000);
    real.frame(far, 60, w, 1, 0);
    await settle();
    real.frame(far, 60, w, 1, 0);
    expect(boxes).toEqual([boxOf(tarawa)]);
    // (zoomed in: the pictures aren't drawn, so neither are their boxes)
    expect(real.off()).toBe(true);
    expect(boxes).toEqual([]);
    expect(real.off()).toBe(false);
    // (and far off again, back they come)
    real.frame(far, 60, w, 1, 0);
    expect(boxes).toEqual([boxOf(tarawa)]);
  });

  it('keeps no box for a picture held but out of view', async () => {
    const real = new RealMap(store, { uHaze: { value: 0.2 } });
    let boxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
    real.onBoxes = (b) => { boxes = b; };
    const w = windowAt({ x: tarawa.x, y: tarawa.y }), over = around(w, tarawa.x, tarawa.y, 60000);
    real.frame(over, 60, w, 1, 0);
    await settle();
    real.frame(over, 60, w, 1, 0);
    expect(boxes.length).toBe(1);
    // (looking at a place a few cells to the east: the picture is still held, but not drawn)
    const away = around(w, tarawa.x + 4 * 2 * tarawa.half / tarawa.k, tarawa.y, 30000);
    real.frame(away, 60, w, 1, 0);
    expect(boxes).toEqual([]);
  });
});
