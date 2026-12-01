import { afterAll, describe, expect, it } from 'vitest';
import { PlaneConnection, splitId } from '../src/online/planeConnection';
import type { Command } from '../src/online/commands';
import type { FromServer } from '../src/online/protocol';
import type { Building } from '../src/world/buildings';
import { setMap } from '../src/world/maps';
import { cell, cellId, PLANE, placement, unplace, windowAt, type PlaneCell } from '../src/world/plane';
import type { BusRoute } from '../src/world/world';

/**
 * A line across a border in the browser (src/online/planeConnection.ts): its pieces, one in each cell, are one line to the game,
 * and a change to it goes to the front as the whole line again.
 */

/** Two cells side by side in one window (no sockets): what the game is told, and what goes to the front, are kept. */
function plane() {
  const a = cell(0, 0), b = cell(0, 1), win = windowAt({ x: a.x + PLANE / 2, y: a.y });
  const bx = (a.x + PLANE / 2 - win.x) * win.k, by = (a.y - win.y) * win.k;
  const link = (c: PlaneCell, slot: number) => ({
    cell: c, id: cellId(c), slot, m: placement(c, win), net: { nodes: [], segs: [] }, netRaw: -1, leftAt: 0, arrived: true, top: -1,
    buildings: new Map<number, Building>(), routes: [] as BusRoute[], junctions: { nodes: [], control: [], heads: [] }, conn: null, rides: null,
  });
  const la = link(a, 1), lb = link(b, 2), sent: Command[] = [], told: FromServer[] = [];
  const p = Object.create(PlaneConnection.prototype) as Record<string, unknown>;
  p.links = new Map([[la.id, la], [lb.id, lb]]);
  p.window = win; p.version = 1; p.booted = true; p.welcomed = true; p.lastView = null; p.shownAs = new Map();
  p.metros = { refusal: () => null };
  p.line = { send: (m: { type: string; cmd?: Command }) => { if (m.type === 'edit' && m.cmd) sent.push(m.cmd); } };
  p.on = { message: (m: FromServer) => told.push(m), vehicles: () => {}, status: () => {} };
  // (in each cell's own metres)
  const inA = (x: number) => unplace(la.m, { x: bx + x, y: by }), inB = (x: number) => unplace(lb.m, { x: bx + x, y: by });
  return { p: p as unknown as { allRoutes(): BusRoute[]; send(m: unknown): void }, la, lb, sent, told, inA, inB, bx, by };
}

describe('a line across a border, in the browser', () => {
  afterAll(() => { setMap('region'); });

  function spanned() {
    setMap('region');
    const t = plane(), key = 'k1abcdefg';
    const span = (stops: { x: number; y: number }[], part: number) => ({ key, part, parts: 2, shuttle: true, stops });
    t.la.routes = [{ id: 4, name: 'Route 4', color: '#2f63b8', stops: [t.inA(-300), t.inA(0)], buses: 2, shuttle: true, owner: 'me', span: span([t.inA(-300), t.inA(300)], 0) }];
    t.lb.routes = [{ id: 1, name: 'Route 4', color: '#2f63b8', stops: [t.inB(0), t.inB(300)], buses: 1, shuttle: true, owner: 'me', span: span([t.inB(-300), t.inB(300)], 1) }];
    return { ...t, key };
  }

  it('shows its pieces as one line, with all their buses', () => {
    const { p, bx } = spanned(), all = p.allRoutes();
    expect(all).toHaveLength(1);
    expect(all[0].stops.map((s) => Math.round(s.x - bx))).toEqual([-300, 0, 300]);
    expect(all[0].buses).toBe(3);
    expect(all[0].shuttle).toBe(true);
  });

  it('shows the pieces as they are while one is out of view', () => {
    const { p, lb } = spanned();
    lb.leftAt = 1;
    expect(p.allRoutes()).toHaveLength(1);
    expect(p.allRoutes()[0].buses).toBe(2);
  });

  it('sends a stop added, or the line discontinued, as the whole line in place of the old', () => {
    const { p, sent, key, bx, by } = spanned(), id = p.allRoutes()[0].id;
    p.send({ type: 'cmd', cmd: { t: 'stop', route: id, p: { x: bx + 150, y: by }, add: true } });
    const grown = sent.pop() as Extract<Command, { t: 'route' }>;
    expect(grown.t).toBe('route');
    expect(grown.relink).toBe(key);
    expect(grown.stops.map((s) => Math.round(s.x - bx))).toEqual([-300, 150, 300]);
    expect(grown.was!.map((s) => Math.round(s.x - bx))).toEqual([-300, 300]);
    expect(grown.label).toEqual({ name: 'Route 4', color: '#2f63b8' });
    p.send({ type: 'cmd', cmd: { t: 'bus', route: id, act: 'delete' } });
    expect(sent.pop()).toMatchObject({ t: 'route', stops: [], relink: key });
    // (a stop taken away that isn't one of the player's: the border stop)
    p.send({ type: 'cmd', cmd: { t: 'stop', route: id, p: { x: bx, y: by }, add: false } });
    expect(sent).toHaveLength(0);
  });

  it('puts a bus more on the piece with the fewest', () => {
    const { p, sent } = spanned(), id = p.allRoutes()[0].id;
    p.send({ type: 'cmd', cmd: { t: 'bus', route: id, act: 'add' } });
    const c = sent.pop() as Extract<Command, { t: 'bus' }>;
    expect(c).toMatchObject({ t: 'bus', act: 'add', route: 1 });
  });

  it('makes a line of one cell one across the border when a stop is added on the other side', () => {
    setMap('region');
    const t = plane();
    t.la.routes = [{ id: 7, name: 'Route 7', color: '#2f9e5a', stops: [t.inA(-400), t.inA(-100)], buses: 2, owner: 'me' }];
    const id = t.p.allRoutes()[0].id;
    expect(splitId(id).id).toBe(7);
    // (a stop on its own side: sent as it is)
    t.p.send({ type: 'cmd', cmd: { t: 'stop', route: id, p: { x: t.bx - 250, y: t.by }, add: true } });
    expect(t.sent.pop()).toMatchObject({ t: 'stop', route: 7 });
    t.p.send({ type: 'cmd', cmd: { t: 'stop', route: id, p: { x: t.bx + 200, y: t.by }, add: true } });
    expect(t.sent.pop()).toMatchObject({ t: 'route', relink: `${t.la.id}#7` });
  });
});
