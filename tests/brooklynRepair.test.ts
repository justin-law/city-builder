import { describe, expect, it } from 'vitest';
import { RoadNetwork, type RSeg } from '../src/net/network';
import type { Building } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { repairBrooklyn } from '../server/brooklynRepair';

const ALONE = [27526, 27530, 27534, 27538, 27539, 27549, 27557, 27561, 27562], KEPT = 27551, COPY = 27553, MADE = 1_794_000_000_000;

/** The stretch as the live world has it: two carriageways of pieces, the middle one of the second carriageway doubled. */
function brooklyn(change?: (segs: RSeg[]) => void, level = 3) {
  const seg = (id: number, a: number, b: number, more: Partial<RSeg> = {}): RSeg => ({ id, a, b, c1: { x: a * 10, y: 3 }, c2: { x: b * 10 - 3, y: 3 }, type: 'highway', lanes: 3, ...more });
  const segs = [
    seg(27526, 1, 2), seg(27530, 2, 3), seg(27534, 3, 4), seg(27538, 4, 5), seg(27539, 5, 6),
    seg(27549, 7, 8), seg(KEPT, 8, 9, { owner: 'justin', made: MADE }), seg(COPY, 8, 9), seg(27557, 9, 10), seg(27561, 10, 11), seg(27562, 11, 12),
  ];
  change?.(segs);
  const nodes = Array.from({ length: 12 }, (_, k) => ({ id: k + 1, x: (k + 1) * 10, y: 0, level }));
  return { net: RoadNetwork.fromSnapshot({ nodes, segs }), buildings: new Map<number, Building>() };
}

describe('the Brooklyn highway built twice', () => {
  it('gives the player the pieces nobody could bulldoze, and takes the copy away', () => {
    const w = brooklyn(), r = repairBrooklyn(w);
    expect(r).toEqual({ owned: ALONE, removed: [COPY], owner: 'justin' });
    for (const id of ALONE) { expect(w.net.segs.get(id)!.owner).toBe('justin'); expect(w.net.segs.get(id)!.made).toBe(MADE); }
    expect(w.net.segs.has(COPY)).toBe(false);
    // (the road stays whole: its own piece still joins the pieces either side)
    expect(w.net.segs.get(KEPT)).toMatchObject({ a: 8, b: 9, owner: 'justin' });
    expect(w.net.nodes.has(8) && w.net.nodes.has(9)).toBe(true);
    expect(w.net.segs.size).toBe(10);
  });
  it('changes nothing the second time', () => {
    const w = brooklyn();
    repairBrooklyn(w);
    const was = JSON.stringify([...w.net.segs.values()]), v = w.net.version, r = repairBrooklyn(w);
    expect(r.owned).toEqual([]);
    expect(r.removed).toEqual([]);
    expect(r.why).toBeUndefined();
    expect(JSON.stringify([...w.net.segs.values()])).toBe(was);
    expect(w.net.version).toBe(v);
  });
  it('leaves a piece that has since found an owner, or gone', () => {
    const w = brooklyn((segs) => { segs.find((s) => s.id === 27530)!.owner = 'someone'; segs.splice(segs.findIndex((s) => s.id === 27534), 1); }), r = repairBrooklyn(w);
    expect(w.net.segs.get(27530)!.owner).toBe('someone');
    expect(r.owned).toEqual(ALONE.filter((id) => id !== 27530 && id !== 27534));
  });
  it('leaves anything that is not an ownerless highway at that height', () => {
    const w = brooklyn((segs) => { segs.find((s) => s.id === 27538)!.type = 'ramp'; segs.find((s) => s.id === 27539)!.tunnel = true; });
    const r = repairBrooklyn(w);
    expect(r.owned).not.toContain(27538);
    expect(r.owned).not.toContain(27539);
    expect(w.net.segs.get(27538)!.owner).toBeUndefined();
  });
  it('does nothing at another height', () => {
    const w = brooklyn(undefined, 1), r = repairBrooklyn(w);
    expect(r.owned).toEqual([]);
    expect(r.removed).toEqual([]);
    expect(w.net.segs.has(COPY)).toBe(true);
  });
  it('does nothing without the piece that says whose it is, and says so', () => {
    const w = brooklyn((segs) => { segs.splice(segs.findIndex((s) => s.id === KEPT), 1); }), r = repairBrooklyn(w);
    expect(r.owned).toEqual([]);
    expect(r.removed).toEqual([]);
    expect(r.why).toMatch(/27551/);
    expect(w.net.segs.has(COPY)).toBe(true);
    expect(w.net.segs.get(27526)!.owner).toBeUndefined();
  });
  it('keeps the copy if it is not on the same two nodes: it would be the only road there', () => {
    const w = brooklyn((segs) => { segs.find((s) => s.id === COPY)!.b = 10; }), r = repairBrooklyn(w);
    expect(r.removed).toEqual([]);
    expect(r.why).toMatch(/27553/);
    expect(w.net.segs.has(COPY)).toBe(true);
  });
  it('keeps the copy if a building depends on it', () => {
    const w = brooklyn();
    w.buildings.set(1, { id: 1, access: { seg: COPY } } as unknown as Building);
    expect(repairBrooklyn(w).removed).toEqual([]);
    expect(w.net.segs.has(COPY)).toBe(true);
  });
  it('finds nothing to do in a world without that highway', () => {
    const w = new World();
    buildRegion(w);
    const was = JSON.stringify([...w.net.segs.values()]);
    expect(repairBrooklyn(w)).toEqual({ owned: [], removed: [] });
    expect(JSON.stringify([...w.net.segs.values()])).toBe(was);
  });
});
