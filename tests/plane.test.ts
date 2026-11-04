import { describe, expect, it } from 'vitest';
import { greatCircle, type LatLon } from '../src/world/geo';
import { cell, cellAt, cellId, cellNamed, cellOf, cellsOver, cellToCell, COLUMNS, fromCell, inCell, LATTICE, merc, place, placement, PLANE, planeToWindow, ROUND, ROW_MAX, ROW_MIN, sameWindow, toCell, unmerc, unplace, windowAt, windowShift, windowToPlane, wrapX } from '../src/world/plane';

const places: [string, LatLon][] = [['New York', { lat: 40.7, lon: -73.97 }], ['the equator', { lat: 0.2, lon: 20 }], ['60 N', { lat: 60, lon: 10 }], ['60 S', { lat: -60, lon: -70 }], ['the antimeridian', { lat: 52, lon: 179.95 }], ['London', { lat: 51.5, lon: -0.12 }]];

describe('the plane grid', () => {
  it('has New York in the middle of row 0, column 0, 50 km across', () => {
    const c = cell(0, 0);
    expect(cellOf({ lat: 40.7, lon: -73.97 })).toMatchObject({ row: 0, col: 0 });
    expect(Math.hypot(toCell(c, { lat: 40.7, lon: -73.97 }).x, toCell(c, { lat: 40.7, lon: -73.97 }).y)).toBeLessThan(1e-6);
    expect(c.half * 2).toBeGreaterThan(49990);
    expect(c.half * 2).toBeLessThan(50010);
  });

  it('fits a whole number of columns round the Earth', () => {
    expect(PLANE * COLUMNS).toBeCloseTo(ROUND, 3);
    expect(Number.isInteger(COLUMNS)).toBe(true);
  });

  it('goes from a place to the plane and back', () => {
    for (const [, p] of places) {
      const q = unmerc(merc(p));
      expect(q.lat).toBeCloseTo(p.lat, 9);
      expect(q.lon).toBeCloseTo(p.lon, 9);
      const c = cellOf(p), back = fromCell(c, toCell(c, p));
      expect(back.lat).toBeCloseTo(p.lat, 9);
      expect(back.lon).toBeCloseTo(p.lon, 9);
      expect(inCell(c, toCell(c, p))).toBe(true);
    }
  });

  it('agrees on a border from both sides to under a millimetre', () => {
    for (const [, p] of places) {
      const c = cellOf(p), east = cell(c.row, c.col + 1), north = cell(Math.min(ROW_MAX, c.row + 1), c.col);
      for (let t = -1; t <= 1; t += 0.25) {
        // Along the east border, then the north one.
        for (const [a, b, q] of [[c, east, { x: c.half, y: t * c.half }], [c, north, { x: t * c.half, y: c.half }]] as const) {
          const there = cellToCell(q, a, b), back = cellToCell(there, b, a);
          expect(Math.hypot(back.x - q.x, back.y - q.y)).toBeLessThan(1e-3);
          // As two places on Earth, by way of each cell's own frame.
          expect(greatCircle(fromCell(a, q), fromCell(b, there))).toBeLessThan(1e-3);
        }
      }
      // An east border lies exactly on the next cell's west one, as whole metres.
      const q = cellToCell({ x: c.half, y: 1234 }, c, east);
      expect(q.x).toBeCloseTo(-east.half, 6);
      expect(q.y).toBeCloseTo(1234, 6);
    }
  });

  it('keeps distances in a cell: within half a percent, by the sine of the latitude', () => {
    for (const [, p] of places) {
      const c = cellOf(p), h = c.half * 0.999, rows = [-h, 0, h], limit = 0.0052 * Math.sin(Math.abs(c.lat) * (Math.PI / 180)) + 2e-4;
      for (const y0 of rows) for (const x0 of rows) for (const y1 of rows) for (const x1 of rows) {
        if (x0 === x1 && y0 === y1) continue;
        const flat = Math.hypot(x1 - x0, y1 - y0), real = greatCircle(fromCell(c, { x: x0, y: y0 }), fromCell(c, { x: x1, y: y1 }));
        expect(Math.abs(flat / real - 1)).toBeLessThan(limit);
      }
    }
    // (New York's own cell is within 0.4%.)
    const c = cell(0, 0), h = c.half;
    const flat = 2 * h, real = greatCircle(fromCell(c, { x: -h, y: h }), fromCell(c, { x: h, y: h }));
    expect(Math.abs(flat / real - 1)).toBeLessThan(0.004);
  });

  it('goes round the antimeridian', () => {
    const c = cellOf({ lat: 52, lon: 179.95 }), past = cellOf({ lat: 52, lon: -179.95 });
    expect(Math.abs(wrapX(c.x - past.x))).toBeLessThan(PLANE * 1.01);
    const a = toCell(c, { lat: 52, lon: -179.95 }), b = toCell(past, { lat: 52, lon: 179.95 });
    // (each sees the other's place just past its own edge, not round the far side of the Earth)
    expect(Math.abs(a.x)).toBeLessThan(2 * c.half);
    expect(Math.abs(b.x)).toBeLessThan(2 * past.half);
    expect(cell(c.row, c.col + COLUMNS)).toMatchObject({ col: c.col });
    const d = greatCircle(fromCell(c, a), { lat: 52, lon: -179.95 });
    expect(d).toBeLessThan(1e-3);
  });

  it('has rows to 80 degrees either way, and refuses others', () => {
    expect(cell(ROW_MAX, 0).lat).toBeLessThanOrEqual(80);
    expect(cell(ROW_MIN, 0).lat).toBeGreaterThanOrEqual(-80);
    expect(() => cell(ROW_MAX + 1, 0)).toThrow();
  });

  it('names cells so a folder and an address can hold them', () => {
    expect(cellId(cell(-3, 12))).toBe('r-3_c12');
    expect(cellNamed('r-3_c12')).toMatchObject({ row: -3, col: 12 });
    expect(cellNamed('nyc')).toBeNull();
    expect(cellNamed(`r0_c${COLUMNS}`)).toBeNull();
  });
});

describe('the window', () => {
  it('sits on the lattice, and overlaps no more than four cells anywhere', () => {
    for (const [, p] of places) for (const dx of [0, 3000, 12345, 30000]) for (const dy of [0, 7000, 30000]) {
      const m = merc(p), w = windowAt({ x: m.x + dx, y: m.y + dy });
      const row = cellAt(w);
      expect(((w.y - row.y) * w.k) / LATTICE).toBeCloseTo(Math.round(((w.y - row.y) * w.k) / LATTICE), 6);
      if (Math.abs(w.x) < ROUND / 2 - PLANE * 2) expect((w.x * w.k) / LATTICE).toBeCloseTo(Math.round((w.x * w.k) / LATTICE), 6); // (round the back of the Earth, a window can't be on both lattices)
      const list = cellsOver(w);
      expect(list.length).toBeGreaterThan(0);
      expect(list.length).toBeLessThanOrEqual(4);
      expect(list[0].row).toBe(cellAt(w).row);
    }
  });

  it('puts the cell it is in where it should be, and a border in the same place from both cells', () => {
    const w = windowAt({ x: cell(0, 0).x + cell(0, 0).half / cell(0, 0).k, y: cell(0, 0).y + 3000 });
    const a = cell(0, 0), b = cell(0, 1), north = cell(1, 0), ma = placement(a, w), mb = placement(b, w), mn = placement(north, w);
    expect(ma.scale).toBeCloseTo(1, 9);
    const q = place(ma, { x: a.half, y: 100 }), r = place(mb, { x: -b.half, y: 100 });
    expect(Math.hypot(q.x - r.x, q.y - r.y)).toBeLessThan(1e-6);
    // Across rows the two sides' scales differ, and the same plane point still lands on the same window point.
    const s = place(ma, { x: 100, y: a.half }), t = place(mn, cellToCell({ x: 100, y: a.half }, a, north));
    expect(Math.hypot(s.x - t.x, s.y - t.y)).toBeLessThan(1e-6);
    expect(Math.abs(mn.scale - 1)).toBeLessThan(0.01);
    expect(mn.scale).not.toBe(1);
    const u = unplace(mn, place(mn, { x: 40, y: 50 }));
    expect(Math.hypot(u.x - 40, u.y - 50)).toBeLessThan(1e-9);
    const v = planeToWindow(w, windowToPlane(w, { x: 12, y: -34 }));
    expect(Math.hypot(v.x - 12, v.y + 34)).toBeLessThan(1e-9);
  });

  it('stays the same window until the camera is past half a lattice step', () => {
    const m = merc({ lat: 40.7, lon: -73.97 }), w = windowAt(m);
    expect(sameWindow(w, windowAt({ x: w.x + 100, y: w.y - 100 }))).toBe(true);
    const next = windowAt({ x: w.x + LATTICE / w.k, y: w.y });
    expect(sameWindow(w, next)).toBe(false);
    expect(windowShift(w, next)).toEqual({ x: LATTICE, y: 0 });
  });

  it('keeps its scale across rows, so moving on is still a shift, until that is too far out', () => {
    const start = windowAt(merc({ lat: 40.7, lon: -73.97 })), row = cellAt(start), north = { x: start.x, y: row.y + PLANE };
    const next = windowAt(north, start);
    expect(cellAt(next).row).toBe(row.row + 1);
    expect(next.k).toBe(start.k);
    expect(next.half).toBe(start.half);
    const s = windowShift(start, next)!;
    expect(s.y % LATTICE).toBeCloseTo(0, 6);
    expect(s.y).toBeGreaterThan(0);
    expect(cellsOver(next).length).toBeLessThanOrEqual(4);
    // The cell it is over is placed by the true sums: a border still comes out in one place from either side.
    const a = cellAt(next), m = placement(a, next), b = cell(a.row, a.col + 1), q = place(m, { x: a.half, y: 100 }), r = place(placement(b, next), { x: -b.half, y: 100 });
    expect(Math.hypot(q.x - r.x, q.y - r.y)).toBeLessThan(1e-6);
    // Far enough north, it starts again at that row's own scale.
    const far = windowAt({ x: start.x, y: row.y + PLANE * 8 }, start);
    expect(far.k).not.toBe(start.k);
    expect(far.k).toBe(cellAt(far).k);
    expect(windowShift(start, far)).toBeNull();
  });

  it('lies across the antimeridian without going round the world', () => {
    const w = windowAt(merc({ lat: 52, lon: 179.99 })), list = cellsOver(w);
    expect(list.length).toBeGreaterThan(1);
    for (const c of list) expect(Math.abs(placement(c, w).dx)).toBeLessThan(PLANE * c.k * 1.5);
  });
});
