import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { planConnection } from '../src/world/autoInterchange';
import { buildLaneGraph } from '../src/net/lanes';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

describe('two-lane ramps', () => {
  const o = drySite(), Q = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  const diamond = () => {
    const w = new World();
    w.addRoad(straight(Q(-900, 0), Q(900, 0)), 'highway', 1);
    w.addRoad(straight(Q(0, -700), Q(0, 700)), 'avenue', 0);
    return w;
  };

  it('Connect plans them on request, priced for the extra lane', () => {
    const one = planConnection(diamond().net, [Q(-400, 0), Q(0, 400)]), two = planConnection(diamond().net, [Q(-400, 0), Q(0, 400)], false, 1, 2);
    if (typeof one === 'string' || typeof two === 'string') throw new Error('no plan');
    const ramps = (c: typeof one) => c.plan.ramps.filter((r) => r.type === 'ramp');
    expect(ramps(one).every((r) => r.lanes === 1)).toBe(true);
    expect(ramps(two).length).toBeGreaterThan(0);
    expect(ramps(two).every((r) => r.lanes === 2)).toBe(true);
    expect(two.plan.cost).toBeGreaterThan(one.plan.cost * 1.3);
  });

  it('the fixed interchanges build them too', () => {
    const w = diamond();
    const fit = w.fitInterchange('diamond', Q(0, 0), false, 1, 2);
    if (!('plan' in fit)) throw new Error(fit.error);
    expect(fit.plan.ramps.filter((r) => r.type === 'ramp').every((r) => r.lanes === 2)).toBe(true);
  });

  it('+ Lane widens a ramp all along, and undoes', () => {
    const w = diamond();
    const c = planConnection(w.net, [Q(-400, 0), Q(0, 400)]);
    if (typeof c === 'string') throw new Error(c);
    w.buildInterchange(c.plan, false);
    // A ramp is in pieces: click its last one.
    const ramp = [...w.net.segs.values()].find((s) => s.type === 'ramp' && w.net.stretch(s.id).length >= 2)!;
    const all = w.net.stretch(ramp.id).map((x) => x.seg);
    const ch = w.laneChange(all[all.length - 1].id, 1);
    if ('error' in ch) throw new Error(ch.error);
    ch.apply();
    expect(all.every((s) => s.lanes === 2)).toBe(true);
    expect(w.laneChange(ramp.id, 1)).toHaveProperty('error'); // (two is the most)
    expect(ch.undo()).toBeNull();
    expect(all.every((s) => s.lanes === 1)).toBe(true);
  });
});

describe('one side of a highway', () => {
  it('puts back a carriageway that was removed, joined to both ends of the gap', () => {
    const o = drySite(), w = new World();
    w.addRoad(straight({ x: o.x - 900, y: o.y }, { x: o.x + 900, y: o.y }), 'highway', 0);
    // Take out the middle of one carriageway (the one going east).
    const east = [...w.net.segs.values()].find((s) => s.type === 'highway' && w.net.nodes.get(s.b)!.x > w.net.nodes.get(s.a)!.x)!;
    const [, rest] = w.net.splitAt(east.id, 0.35)!;
    const [mid] = w.net.splitAt(rest, 0.45)!;
    w.net.removeSeg(mid);
    const ends = [...w.net.nodes.values()].filter((n) => w.net.segsAt(n.id).length === 1 && Math.abs(n.x - o.x) < 600).sort((a, b) => a.x - b.x);
    expect(ends).toHaveLength(2);
    const before = w.net.segs.size;
    const ids = w.addRoad(straight(ends[0], ends[1]), 'highway', 0, 'auto', true);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      const s = w.net.segs.get(id)!;
      expect(s.type).toBe('highway');
      expect(w.net.nodes.get(s.b)!.x).toBeGreaterThan(w.net.nodes.get(s.a)!.x); // going east, the way it was drawn
    }
    expect(w.net.segs.size).toBe(before + ids.length);
    // Joined: both ends of the gap now carry on.
    for (const n of ends) expect(w.net.segsAt(n.id)).toHaveLength(2);
  });
});

describe('highways that gain or lose lanes', () => {
  it('taper over a distance instead of stepping (no lane jumps sideways where the count changes)', async () => {
    const { inspect } = await import('../scripts/lab/check');
    const { buildLaneGraph } = await import('../src/net/lanes');
    const o = drySite(), w = new World();
    w.addRoad(straight({ x: o.x - 700, y: o.y }, { x: o.x + 700, y: o.y }), 'highway', 1);
    for (const s of [...w.net.segs.values()]) { const c = w.net.cubic(s); w.net.splitSeg(s.id, (o.x - c.p0.x) / (c.p3.x - c.p0.x)); }
    for (const s of [...w.net.segs.values()]) if (w.net.pointAt(s, 0.5).x > o.x) w.net.setLanes(s.id, 5);
    const snap = w.net.snapshot(), g = buildLaneGraph(snap);
    const r = inspect(snap, g);
    expect(r.problems.filter((p) => p.startsWith('kink'))).toEqual([]);
    // Every lane of the wide half has somewhere to go (westbound: two lanes merge away).
    for (const e of g.edges) if (e.out.length) for (const l of e.lanes) expect(g.pieces[l].out.length).toBeGreaterThan(0);
  });
});

describe('ramps meet highways at a gore, beside a speed-change lane', () => {
  it('every ramp end on the highway leaves or joins beside the through lanes, and removing a ramp takes its lane away', () => {
    const o = drySite(), Q = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
    const w = new World();
    w.addRoad(straight(Q(-900, 0), Q(900, 0)), 'highway', 1);
    w.addRoad(straight(Q(0, -700), Q(0, 700)), 'avenue', 0);
    const c = planConnection(w.net, [Q(-400, 0), Q(0, 400)]);
    if (typeof c === 'string') throw new Error(c);
    w.buildInterchange(c.plan, false);
    const hw = () => [...w.net.segs.values()].filter((s) => s.type === 'highway');
    // Four ramp ends on the highway, each beside a speed-change lane: the piece next to it has a lane more.
    const gores = [...w.net.nodes.values()].filter((n) => w.net.segsAt(n.id).some((s) => s.type === 'ramp') && w.net.segsAt(n.id).filter((s) => s.type === 'highway').length === 2);
    expect(gores).toHaveLength(4);
    for (const n of gores) {
      const r = w.net.segsAt(n.id).find((s) => s.type === 'ramp')!;
      expect(r.port?.[r.a === n.id ? 'a' : 'b']).toBeTruthy(); // (starts beside the highway, not on its centreline)
      const lanes = w.net.segsAt(n.id).filter((s) => s.type === 'highway').map((s) => s.lanes).sort();
      expect(lanes).toEqual([3, 4]);
    }
    expect(hw().some((s) => s.aux)).toBe(true);
    // Every lane goes somewhere, and every movement still works.
    const g = buildLaneGraph(w.net.snapshot());
    for (const e of g.edges) if (e.out.length) for (const l of e.lanes) expect(g.pieces[l].out.length).toBeGreaterThan(0);
    // Take the ramps away: the highway is back to three lanes everywhere.
    for (const s of [...w.net.segs.values()]) if (s.type === 'ramp') w.net.removeSeg(s.id);
    expect(hw().every((s) => s.lanes === 3 && !s.aux)).toBe(true);
  });
});
