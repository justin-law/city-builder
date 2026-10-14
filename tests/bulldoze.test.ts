import { describe, expect, it } from 'vitest';
import { cubicLength, straight } from '../src/net/geometry';
import { BULLDOZE_MAX, World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

describe('bulldozing a long road', () => {
  const o = drySite();
  const road = (len: number, type: 'avenue' | 'highway' = 'avenue') => {
    const w = new World();
    w.addRoad(straight({ x: o.x, y: o.y }, { x: o.x + len, y: o.y }), type, type === 'highway' ? 1 : 0);
    return w;
  };
  const lengths = (w: World) => [...w.net.segs.values()].map((s) => Math.round(cubicLength(w.net.cubic(s)))).sort((a, b) => a - b);

  it('takes a stretch from the middle, leaving both ends', () => {
    const w = road(600), s = [...w.net.segs.values()][0];
    const piece = w.bulldozePiece(s, 0.5);
    expect(cubicLength(w.net.cubic(piece))).toBeCloseTo(BULLDOZE_MAX, 0);
    w.net.removeSeg(piece.id);
    expect(lengths(w)).toEqual([250, 250]);
  });

  it('shortens a road from the end clicked, without leaving a stub', () => {
    const w = road(600), s = [...w.net.segs.values()][0];
    w.net.removeSeg(w.bulldozePiece(s, 0.97).id); // 18 m from the end: the last 100 m go
    expect(lengths(w)).toEqual([500]);
    const t = [...w.net.segs.values()][0];
    w.net.removeSeg(w.bulldozePiece(t, 0.86).id); // 70 m from the end: 100 m around it would leave a 20 m stub, so that goes too
    expect(lengths(w)).toEqual([380]);
    const u = [...w.net.segs.values()][0];
    w.net.removeSeg(w.bulldozePiece(u, 0.5).id); // the middle of what is left: both ends stay
    expect(lengths(w)).toEqual([140, 140]);
  });

  it('takes a short road whole, and one carriageway of a highway at a time', () => {
    const w = road(110), s = [...w.net.segs.values()][0];
    expect(w.bulldozeSpan(s, 0.5)).toEqual([0, 1]);
    const h = road(800, 'highway');
    const before = h.net.segs.size, cw = [...h.net.segs.values()][0];
    h.net.removeSeg(h.bulldozePiece(cw, 0.5).id);
    expect(h.net.segs.size).toBe(before + 1); // one carriageway split in two around the gap; the other untouched
  });
});
