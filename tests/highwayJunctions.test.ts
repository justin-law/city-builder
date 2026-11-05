import { describe, expect, it } from 'vitest';
import { bez, straight, type Cubic, type V2 } from '../src/net/geometry';
import type { Command } from '../src/online/commands';
import { findJunctions, junctionOn, previewRamps } from '../src/online/junctions';
import { applyShared } from '../src/online/shared';
import { World } from '../src/world/world';

/** A street north–south through the origin (built by ann), and a highway east–west over it drawn in four pieces. */
const P = (x: number, y: number): V2 => ({ x, y });
const street = (a: V2, b: V2, ...more: V2[]): Command => ({ t: 'road', c: straight(a, b), ...(more.length ? { then: more.map((p, k) => straight(k ? more[k - 1] : b, p)) } : {}), type: 'street', level: 0, bridge: 'auto' });
const HW: Cubic[] = [straight(P(-700, 0), P(-350, 0)), straight(P(-350, 0), P(50, 0)), straight(P(50, 0), P(350, 0)), straight(P(350, 0), P(700, 0))];
const highway = (ramps: 'ramps' | 'bridge'): Command => ({ t: 'road', c: HW[0], then: HW.slice(1), type: 'highway', level: 1, bridge: 'auto', ramps });
const run = (w: World, cmd: Command, who = 'ann') => { const r = applyShared(w, cmd, who, 1000); if (r.ok) w.commit(); return r; };

function crossing(): World {
  const w = new World();
  expect(run(w, street(P(0, -300), P(0, 100), P(0, 390))).ok).toBe(true);
  return w;
}
const kinds = (w: World) => [...w.net.segs.values()].map((s) => s.type).sort();

describe('highway junctions in the shared world', () => {
  it('builds a diamond where a highway drawn with ramps crosses a street, and one undo takes it all back', () => {
    const w = crossing(), before = kinds(w);
    const r = run(w, highway('ramps'));
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/Ramps at a street \(4\)/);
    const ramps = [...w.net.segs.values()].filter((s) => s.type === 'ramp');
    expect(ramps.length).toBeGreaterThanOrEqual(4);
    expect(ramps.every((s) => s.owner === 'ann' && s.made === 1000)).toBe(true);
    // The highway passes over the street there.
    const hw = [...w.net.segs.values()].filter((s) => s.type === 'highway');
    expect(hw.every((s) => w.net.nodes.get(s.a)!.level === 1)).toBe(true);
    // One undo step: highway, ramps and the street's split at the ramps all go back to how they were.
    expect(r.ok && r.undo!()).toBe(null);
    w.commit();
    expect(kinds(w)).toEqual(before);
  });

  it('still passes over (with ramps) where two pieces of the stroke meet right over the street', () => {
    const w = crossing();
    const r = run(w, { t: 'road', c: straight(P(-340, 0), P(0, 0)), then: [straight(P(0, 0), P(340, 0))], type: 'highway', level: 1, bridge: 'auto', ramps: 'ramps' });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/Ramps at a street \(4\)/);
    // (no highway joins the street at the ground)
    expect([...w.net.nodes.values()].some((n) => w.net.segsAt(n.id).some((s) => s.type === 'highway') && w.net.segsAt(n.id).some((s) => s.type === 'street'))).toBe(false);
  });

  it('builds no ramps with Bridge only', () => {
    const w = crossing();
    const r = run(w, highway('bridge'));
    expect(r.ok, r.text).toBe(true);
    expect([...w.net.segs.values()].some((s) => s.type === 'ramp')).toBe(false);
    expect([...w.net.segs.values()].filter((s) => s.type === 'highway').length).toBeGreaterThan(0);
  });

  /** A street of the given player's across where the ramps will go, with a house along it: both in the way. */
  function inTheWay(who: string) {
    const w = crossing();
    // (where a ramp will run: worked out on a copy first)
    const dry = previewRamps(w, HW, 1, false, 'ann', () => new World());
    const ramp = dry.ramps.find((r) => r.pieces[0].c.p0.x > 100 && r.pieces[0].c.p0.y > 0)!;
    const m = bez(ramp.pieces[0].c, 0.6);
    expect(run(w, street(P(m.x - 70, m.y), P(m.x + 70, m.y)), who).ok).toBe(true);
    const placed = run(w, { t: 'place', kind: 'house', p: P(m.x + 25, m.y - 14) }, who);
    expect(placed.ok, placed.text).toBe(true);
    const house = [...w.buildings.values()].find((b) => b.kind === 'house')!;
    return { w, house };
  }

  it('lists the buildings and roads that block the ramps, and knocks down the player\'s own', () => {
    const { w, house } = inTheWay('ann');
    const pre = previewRamps(w, HW, 1, false, 'ann', () => new World());
    const jp = pre.result.plans[0];
    expect(jp.victims.map((b) => b.id)).toContain(house.id);
    expect(jp.cuts.length).toBeGreaterThan(0);
    expect(jp.theirs.buildings.length + jp.theirs.cuts.length).toBe(0);
    const r = run(w, highway('ramps'));
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/Ramps at a street/);
    expect(r.text).toMatch(/made way/);
    expect(w.buildings.has(house.id)).toBe(false);
    // Undone: the house and the street are back.
    expect(r.ok && r.undo!()).toBe(null);
    w.commit();
    expect(w.buildings.has(house.id)).toBe(true);
    expect([...w.net.segs.values()].some((s) => s.type === 'ramp' || s.type === 'highway')).toBe(false);
  });

  it('leaves the ramps out, and says so, where they would knock down someone else\'s work', () => {
    const { w, house } = inTheWay('bob');
    const pre = previewRamps(w, HW, 1, false, 'ann', () => new World());
    expect(pre.result.plans[0].theirs.buildings.map((b) => b.id)).toContain(house.id);
    expect(pre.result.plans[0].theirs.cuts.length).toBeGreaterThan(0);
    const r = run(w, highway('ramps'));
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/Left out at a street: the ramps would knock down 1 building and a road that a signed-in player made, or that came with the map/);
    expect(w.buildings.has(house.id)).toBe(true);
    expect([...w.net.segs.values()].some((s) => s.type === 'ramp')).toBe(false);
  });

  it('builds a junction from its pin, swaps it for another, and Bridge only takes the ramps away', () => {
    const w = crossing();
    expect(run(w, highway('bridge')).ok).toBe(true);
    const j = findJunctions(w.net).find((x) => x.kind === 'road')!;
    expect(j).toBeTruthy();
    expect(junctionOn(new World(), w, j, 'bridge', 'ann')).toMatch(/no ramps/);
    const d = run(w, { t: 'junction', p: j.at, style: 'diamond' });
    expect(d.ok, d.text).toBe(true);
    expect([...w.net.segs.values()].filter((s) => s.type === 'ramp').length).toBeGreaterThanOrEqual(4);
    // Someone else can't change it.
    expect(run(w, { t: 'junction', p: j.at, style: 'bridge' }, 'bob').text).toMatch(/someone else's/);
    const ring = run(w, { t: 'junction', p: j.at, style: 'roundabout' });
    expect(ring.ok, ring.text).toBe(true);
    expect([...w.net.segs.values()].some((s) => s.type === 'ring')).toBe(true);
    const off = run(w, { t: 'junction', p: j.at, style: 'bridge' });
    expect(off.ok, off.text).toBe(true);
    expect([...w.net.segs.values()].some((s) => s.type === 'ramp')).toBe(false);
    // ...and each is one undo step.
    expect(off.ok && off.undo!()).toBe(null);
    w.commit();
    expect([...w.net.segs.values()].some((s) => s.type === 'ramp')).toBe(true);
  });

  it('builds flyovers where a highway with ramps crosses a highway that is up already', () => {
    const w = new World();
    expect(run(w, { t: 'road', c: straight(P(0, -900), P(0, -500)), then: [straight(P(0, -500), P(0, -100)), straight(P(0, -100), P(0, 300)), straight(P(0, 300), P(0, 700)), straight(P(0, 700), P(0, 900))], type: 'highway', level: 1, bridge: 'auto', ramps: 'bridge' }).ok).toBe(true);
    const r = run(w, { t: 'road', c: straight(P(-900, 0), P(-500, 0)), then: [straight(P(-500, 0), P(-100, 0)), straight(P(-100, 0), P(300, 0)), straight(P(300, 0), P(700, 0)), straight(P(700, 0), P(900, 0))], type: 'highway', level: 1, bridge: 'auto', ramps: 'ramps' });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/Ramps at a highway \(\d+\)/);
  });
});
