import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command, type Result } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { coastX, terrainStamps } from '../src/world/water';
import { World } from '../src/world/world';

/**
 * In the shared world a bulldozed road, a roundabout and a blueprint can each be taken back, as any other edit can: the roads,
 * the buildings and the ground exactly as they were. And like any other, not once somebody has built on what it would undo:
 * then it is refused whole, and nothing is half put back.
 */
function run(w: World, player: string, cmd: Command): Result {
  w.plots!.as(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const undo = (w: World, player: string, r: Result): string | null => {
  if (!r.ok || !r.undo) throw new Error('nothing to take back');
  w.plots!.as(player);
  const err = r.undo();
  w.commit();
  return err;
};
const road = (x0: number, y0: number, x1: number, y1: number, type: 'street' | 'avenue' = 'street'): Command => ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type, level: 0, bridge: 'auto' });
function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  return w;
}
/** The roads piece by piece, the buildings and the ground: everything an undo has to put back, whatever order it is held in. */
type State = Map<string, string>;
function state(w: World): State {
  const s = w.net.snapshot(), out: State = new Map([['ground', String(terrainStamps().length)]]);
  for (const n of s.nodes) out.set(`node ${n.id}`, JSON.stringify(n));
  for (const g of s.segs) out.set(`road ${g.id}`, JSON.stringify(g));
  // (a building is put back on its road by where it stands, World.commit: the same road, the place along it to the centimetre. Not the side: a house at the very end of a street is on either)
  for (const b of w.buildings.values()) out.set(`building ${b.id}`, JSON.stringify({ ...b, access: b.access && { seg: b.access.seg, x: Math.round(b.access.x * 100), y: Math.round(b.access.y * 100) } }));
  return out;
}
/** What differs between two states (the first few), for a test to say. */
function changes(was: State, now: State): string[] {
  const out: string[] = [];
  for (const [k, v] of was) {
    const n = now.get(k);
    if (n === v) continue;
    let i = 0;
    while (n !== undefined && n[i] === v[i]) i++;
    out.push(`${k}: ${n === undefined ? 'gone' : `was ...${v.slice(Math.max(0, i - 40), i + 80)} is ...${n.slice(Math.max(0, i - 40), i + 80)}`}`);
  }
  for (const k of now.keys()) if (!was.has(k)) out.push(`${k}: new`);
  return out.slice(0, 6);
}

describe('a bulldozed road, in the shared world', () => {
  it('comes back as it was: its zoning, its owner, and the roads it met', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(-3750, 0, -3750, 300)).ok).toBe(true);
    expect(run(w, 'ann', road(-3900, 150, -3600, 150)).ok).toBe(true); // (across it: four pieces at a junction)
    expect(run(w, 'ann', { t: 'zone', p: { x: -3735, y: 60 }, zone: 'res-low' }).ok).toBe(true);
    const before = state(w), r = run(w, 'ann', { t: 'bulldoze', p: { x: -3750, y: 60 } });
    expect(r.ok, r.text).toBe(true);
    expect(changes(before, state(w))).not.toEqual([]);
    expect(undo(w, 'ann', r)).toBeNull();
    expect(changes(before, state(w))).toEqual([]);
  });

  it('comes back whole when only a stretch of a long road was taken', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(-3900, 500, -3520, 500, 'avenue')).ok).toBe(true);
    const before = state(w), pieces = w.net.segs.size, r = run(w, 'ann', { t: 'bulldoze', p: { x: -3700, y: 500 } });
    expect(r.ok && r.text).toMatch(/m of road removed/);
    expect(w.net.segs.size).toBe(pieces + 1); // (cut in three, the middle gone)
    expect(undo(w, 'ann', r)).toBeNull();
    expect(changes(before, state(w))).toEqual([]);
  });

  it('stays gone, and says why, once somebody has built where it ran', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(-3750, 0, -3750, 300)).ok).toBe(true);
    const r = run(w, 'ann', { t: 'bulldoze', p: { x: -3750, y: 150 } });
    expect(r.ok).toBe(true);
    expect(run(w, 'bob', road(-3900, 150, -3600, 150)).ok).toBe(true); // (bob's street, across where it was)
    const after = state(w);
    expect(undo(w, 'ann', r)).toMatch(/built there since/);
    expect(changes(after, state(w))).toEqual([]);
  });

  it('lets the road itself be taken back after that: undo, and undo again', () => {
    const w = sharedWorld();
    const built = run(w, 'ann', road(-3750, 20, -3750, 120)), there = state(w);
    const gone = run(w, 'ann', { t: 'bulldoze', p: { x: -3750, y: 70 } }), empty = state(w);
    expect(undo(w, 'ann', gone)).toBeNull();
    expect(changes(there, state(w))).toEqual([]);
    // (the road's own undo knows it again: it used to answer that the road had been changed since)
    expect(undo(w, 'ann', built)).toBeNull();
    expect(changes(empty, state(w))).toEqual([]);
  });
});

describe('a roundabout, in the shared world', () => {
  /** Two of ann's streets crossing, one lined with houses. */
  function crossing(): World {
    const w = sharedWorld();
    expect(run(w, 'ann', road(-3750, 0, -3750, 300)).ok).toBe(true);
    expect(run(w, 'ann', road(-3900, 150, -3600, 150)).ok).toBe(true);
    expect(run(w, 'ann', { t: 'subdivide', p: { x: -3750, y: 60 } }).ok).toBe(true);
    return w;
  }

  it('is taken back: the junction as it was, and the houses it knocked down', () => {
    const w = crossing(), before = state(w), houses = w.buildings.size;
    const r = run(w, 'ann', { t: 'roundabout', p: { x: -3750, y: 150 }, lanes: 2 });
    expect(r.ok, r.text).toBe(true);
    expect([...w.net.segs.values()].some((s) => s.type === 'ring')).toBe(true);
    expect(w.buildings.size).toBeLessThan(houses); // (a large one takes the corner lots)
    expect(undo(w, 'ann', r)).toBeNull();
    expect(changes(before, state(w))).toEqual([]);
  });

  it('stays, and says why, once somebody has built onto it', () => {
    const w = crossing();
    const r = run(w, 'ann', { t: 'roundabout', p: { x: -3750, y: 150 }, lanes: 2 });
    expect(r.ok, r.text).toBe(true);
    const ring = [...w.net.segs.values()].find((s) => s.type === 'ring')!, on = w.net.pointAt(ring, 0.5);
    const out = { x: on.x + (on.x - -3750) * 6, y: on.y + (on.y - 150) * 6 };
    expect(run(w, 'bob', { t: 'road', c: straight(on, out), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    const after = state(w);
    expect(undo(w, 'ann', r)).toMatch(/since/);
    expect(changes(after, state(w))).toEqual([]);
  });
});

describe('a blueprint, in the shared world', () => {
  const plan = (x: number): Command => ({ t: 'blueprint', items: [
    road(x, 0, x, 300), road(x - 150, 150, x + 150, 150),
    { t: 'zone', p: { x: x + 15, y: 60 }, zone: 'res-low' },
    { t: 'place', kind: 'park', p: { x: x - 20, y: 240 } },
  ] });

  it('is taken back whole by one undo: its roads, its zoning and its park', () => {
    const w = sharedWorld(), before = state(w);
    const r = run(w, 'ann', plan(-3750));
    expect(r.ok, r.text).toBe(true);
    expect([...w.buildings.values()].some((b) => b.kind === 'park' && b.owner === 'ann')).toBe(true);
    expect(undo(w, 'ann', r)).toBeNull();
    expect(changes(before, state(w))).toEqual([]);
  });

  it('puts back what it cleared, and the zoning it changed on a road that was there', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(-3750, 0, -3750, 300)).ok).toBe(true);
    expect(run(w, 'ann', { t: 'subdivide', p: { x: -3750, y: 150 } }).ok).toBe(true);
    const before = state(w);
    // Shops where her houses stand, and a road through them.
    const r = run(w, 'ann', { t: 'blueprint', items: [{ t: 'zone', p: { x: -3735, y: 150 }, zone: 'com-low' }, road(-3740, 100, -3600, 100)] });
    expect(r.ok, r.text).toBe(true);
    expect(changes(before, state(w))).not.toEqual([]);
    expect(undo(w, 'ann', r)).toBeNull();
    expect(changes(before, state(w))).toEqual([]);
  });

  it('gives back the water a port in it filled in', () => {
    const w = sharedWorld(), y = 1000, x = coastX(y) - 10, before = state(w);
    const r = run(w, 'ann', { t: 'blueprint', items: [
      { t: 'road', c: straight({ x, y: y - 190 }, { x, y: y + 190 }), type: 'avenue', level: 0, bridge: 'auto' },
      { t: 'place', kind: 'seaport', p: { x: x + 60, y } },
    ] });
    expect(r.ok, r.text).toBe(true);
    expect(Number(state(w).get('ground'))).toBeGreaterThan(Number(before.get('ground')));
    expect(undo(w, 'ann', r)).toBeNull();
    expect(changes(before, state(w))).toEqual([]);
  });

  it('stays whole, and says why, once somebody has built onto its roads', () => {
    const w = sharedWorld();
    const r = run(w, 'ann', plan(-3750));
    expect(r.ok, r.text).toBe(true);
    expect(run(w, 'bob', road(-3750, 300, -3600, 420)).ok).toBe(true); // (bob's street, from the end of hers)
    const after = state(w);
    expect(undo(w, 'ann', r)).toMatch(/since/);
    expect(changes(after, state(w))).toEqual([]);
  });
});
