import { afterAll, describe, expect, it } from 'vitest';
import { PlaneConnection, splitId } from '../src/online/planeConnection';
import type { FromServer } from '../src/online/protocol';
import type { Building } from '../src/world/buildings';
import { setMap } from '../src/world/maps';
import { cell, placement, windowAt } from '../src/world/plane';

type World = Extract<FromServer, { type: 'world' }>;

/** One cell's worth of a PlaneConnection that has given the game its first world, without the sockets: what it tells the game is kept. */
function plane() {
  const c = cell(0, 0), win = windowAt({ x: 0, y: 0 }), told: World[] = [];
  const link = {
    cell: c, id: `${c.row}:${c.col}`, slot: 1, m: placement(c, win), net: { nodes: [], segs: [] }, netRaw: -1, leftAt: 0, arrived: false, top: -1,
    buildings: new Map<number, Building>(), routes: [], junctions: { nodes: [], control: [], heads: [] }, conn: null,
  };
  const p = Object.create(PlaneConnection.prototype) as Record<string, unknown>;
  p.links = new Map([[link.id, link]]);
  p.window = win; p.version = 1; p.booted = true; p.welcomed = true; p.lastView = null; p.startAt = { x: 0, y: 0 };
  p.on = { message: (m: FromServer) => { if (m.type === 'world') told.push(m); }, vehicles: () => {}, status: () => {} };
  return { p: p as unknown as { cellWorld(l: unknown, m: World): void }, link, told };
}

const lot = (id: number, x: number): Building => ({ id, kind: 'house', ox: x, oy: 0, ux: 1, uy: 0, vx: 0, vy: 1, w: 12, d: 20, access: null, spaces: [], blocks: [], paved: [], households: 1, jobs: 0 });
/** A cell's world as it sends it to a line just opened: whole (`full`), with the buildings round the view. */
const whole = (add: Building[], top: number): World => ({ type: 'world', full: true, netVersion: 1, add, remove: [], top, razed: [], routes: [], net: { nodes: [], segs: [] }, junctions: { nodes: [], control: [], heads: [] } });

describe('a cell whose line dropped and came back', () => {
  afterAll(() => { setMap('region'); });

  it('takes away the buildings its world no longer lists: knocked down meanwhile, or out of view now', () => {
    setMap('region');
    const { p, link, told } = plane(), held = new Set<number>();
    const take = () => { for (const m of told.splice(0)) { for (const r of m.remove) held.delete(r); for (const b of m.add) held.add(b.id); } };
    p.cellWorld(link, whole([lot(1, 0), lot(2, 30), lot(3, 60)], 3));
    take();
    expect([...held].map((id) => splitId(id).id).sort()).toEqual([1, 2, 3]);
    // The server went down and came back (a deploy): the cell knows nothing of what this browser held, and sends its world whole.
    // Building 2 was bulldozed meanwhile, and 3 is out of the view now. It will never say either is gone.
    p.cellWorld(link, whole([lot(1, 0)], 3));
    const last = told[told.length - 1];
    take();
    expect([...held].map((id) => splitId(id).id)).toEqual([1]);
    expect([...link.buildings.keys()]).toEqual([1]);
    // (no dust or scaffolding for them: they left the view, as far as the game can tell)
    expect((last.left ?? []).map((id) => splitId(id).id).sort()).toEqual([2, 3]);
  });
});

describe('a cell the window has moved on from', () => {
  afterAll(() => { setMap('region'); });

  it('keeps what it is still sent to itself: the game holds nothing of a cell outside its window', () => {
    setMap('region');
    const { p, link, told } = plane();
    p.cellWorld(link, whole([lot(1, 0)], 1));
    told.length = 0;
    // The window has moved on (the cell keeps its socket a while, in case it comes back), and buildings sent before it heard arrive.
    link.leftAt = 1;
    p.cellWorld(link, { type: 'world', full: false, netVersion: 1, add: [lot(2, 30)], remove: [], top: 2, razed: [], routes: [] });
    expect(told).toEqual([]);
    // (kept for when the window comes back, when everything is put together again from what each cell holds)
    expect([...link.buildings.keys()]).toEqual([1, 2]);
  });
});
