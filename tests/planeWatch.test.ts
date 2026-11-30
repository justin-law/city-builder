import { describe, expect, it } from 'vitest';
import { PlaneConnection } from '../src/online/planeConnection';
import { cell, cellId, placement, windowAt } from '../src/world/plane';

/**
 * Which cells a PlaneConnection tells the front it is watching, without the sockets. Each time a cell is watched again the front
 * sends its whole description again (with its water: hundreds of kB for a coast), so a cell beside the view must not flicker in
 * and out of the list as the view moves or the street is put under a new place: on the way down from the globe that held up
 * New York's own world behind four copies of the cell next to it.
 */
function plane() {
  const a = cell(0, 0), b = cell(0, 1), win = windowAt({ x: a.x, y: a.y }), sent: { ids: string[] }[] = [];
  const link = (c: typeof a) => ({ cell: c, id: cellId(c), slot: 1, m: placement(c, win), leftAt: 0, state: 'built' });
  const p = Object.create(PlaneConnection.prototype) as Record<string, unknown>;
  p.links = new Map([link(a), link(b)].map((l) => [l.id, l]));
  p.window = win; p.lastView = null; p.startAt = { x: 0, y: 0 };
  p.watching = null; p.watched = new Set();
  p.moving = { at: null, vx: 0, vy: 0 };
  p.line = { send: (m: { type: string; ids: string[] }) => { if (m.type === 'cells') sent.push(m); } };
  const border = a.half; // (where the second cell starts, in the window's metres)
  const look = (x1: number) => { p.lastView = { type: 'view', x0: x1 - 4000, x1, y0: -2000, y1: 2000 }; (p as unknown as { watch(): void }).watch(); };
  const ids = () => sent[sent.length - 1]?.ids ?? [];
  return { p, a: cellId(a), b: cellId(b), border, look, ids, sent };
}

describe('the cells a browser watches', () => {
  it('keeps a neighbour it was watching until the view is well clear of it', () => {
    const { a, b, border, look, ids } = plane();
    look(border - 1000);
    expect(ids()).toEqual([a, b]);
    // (a little further off: it would not have been watched from here, but it was, so it stays)
    look(border - 5000);
    expect(ids()).toEqual([a, b]);
    // (well clear)
    look(border - 20000);
    expect(ids()).toEqual([a]);
    // (and from there, a little nearer is not near enough to start again)
    look(border - 5000);
    expect(ids()).toEqual([a]);
  });

  it('keeps what it was watching while the street is put under a place and has no view yet', () => {
    const { p, a, b, border, look, ids } = plane();
    look(border - 1000);
    expect(ids()).toEqual([a, b]);
    // (as goTo leaves it, before the view of the new place is sent)
    p.lastView = null; p.watching = null;
    (p as unknown as { watch(): void }).watch();
    expect(ids()).toEqual([a, b]);
  });

  it('drops a cell the window has left', () => {
    const { p, a, b, border, look, ids } = plane();
    look(border - 1000);
    (p.links as Map<string, { leftAt: number }>).get(b)!.leftAt = 1;
    look(border - 1000);
    expect(ids()).toEqual([a]);
  });
});
