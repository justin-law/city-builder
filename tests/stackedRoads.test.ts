import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { buildLaneGraph } from '../src/net/lanes';
import type { RSeg } from '../src/net/network';
import { hasAccess, ROAD_TYPES, stackError, type RoadTypeId } from '../src/net/roadTypes';
import { applyCommand, type Command } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

const levelsOf = (w: World, segs: RSeg[]) => [...new Set(segs.map((s) => w.net.nodes.get(s.a)!.level))].sort();

describe('stacked roads', () => {
  for (const type of Object.keys(ROAD_TYPES).filter((t) => !ROAD_TYPES[t as RoadTypeId].hidden) as RoadTypeId[]) {
    for (const decks of [2, 3]) {
      it(`builds a ${decks}-deck ${type}, each deck on its own level and its own nodes`, () => {
        const w = new World();
        const base = type === 'highway' ? 1 : 0;
        const ids = w.addStacked(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), type, base, decks);
        const segs = ids.map((id) => w.net.segs.get(id)!);
        expect(levelsOf(w, segs)).toEqual(Array.from({ length: decks }, (_, k) => base + k));
        for (const s of segs) {
          const a = w.net.nodes.get(s.a)!, b = w.net.nodes.get(s.b)!;
          expect(a.level).toBe(b.level); // (no deck dives to meet another)
          expect(s.deck ?? 0).toBe(a.level - base);
        }
        // No node is shared between decks: each is a road of its own.
        const byNode = new Map<number, Set<number>>();
        for (const s of segs) for (const n of [s.a, s.b]) (byNode.get(n) ?? byNode.set(n, new Set()).get(n)!).add(w.net.nodes.get(n)!.level);
        for (const lv of byNode.values()) expect(lv.size).toBe(1);
      });
    }
  }

  it('carries each deck on into the same deck of the next piece', () => {
    const w = new World();
    w.addStacked(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'avenue', 0, 3);
    w.addStacked(straight({ x: 300, y: 0 }, { x: 600, y: 100 }), 'avenue', 0, 3);
    const joints = [...w.net.nodes.values()].filter((n) => Math.hypot(n.x - 300, n.y) < 1);
    expect(joints.map((n) => n.level).sort()).toEqual([0, 1, 2]);
    for (const n of joints) expect(w.net.segsAt(n.id)).toHaveLength(2);
  });

  it('meets a road it crosses only on the deck at that road\'s height', () => {
    const w = new World();
    w.addRoad(straight({ x: 300, y: -200 }, { x: 300, y: 200 }), 'street', 0);
    w.addStacked(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0, 2);
    const at = [...w.net.nodes.values()].filter((n) => Math.hypot(n.x - 300, n.y) < 1);
    expect(at).toHaveLength(1);
    expect(at[0].level).toBe(0);
    expect(w.net.segsAt(at[0].id)).toHaveLength(4);
  });

  it('keeps the decks a level apart over water', () => {
    const w = new World();
    w.addStacked(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'stroad', 0, 2);
    // (the default map has water across this line: each deck gets a bridge over it)
    const segs = [...w.net.segs.values()], lo = segs.find((s) => s.bridge && !s.deck), hi = segs.find((s) => s.bridge && s.deck === 1);
    if (!lo || !hi) throw new Error('no bridges');
    expect(w.net.levelAt(lo, 0.5)).toBeGreaterThan(0.5); // (the bottom deck climbs over the water)
    for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) expect(w.net.levelAt(hi, t) - w.net.levelAt(lo, t)).toBeCloseTo(1, 5);
  });

  it('says when a stack can\'t be built', () => {
    expect(stackError(0, 1)).toBeNull();
    expect(stackError(0, 3)).toBeNull();
    expect(stackError(-1, 2)).toMatch(/Tunnels/);
    expect(stackError(3, 3)).toMatch(/Too high/);
  });
});

/** Can traffic get from any lane of segments `from` to any lane of segments `to`? */
function reaches(w: World, from: (s: RSeg) => boolean, to: (s: RSeg) => boolean): boolean {
  const g = buildLaneGraph(w.net.snapshot());
  const segOf = (p: number) => { const e = g.pieces[p].edge; return e >= 0 ? w.net.segs.get(g.edges[e].seg) : undefined; };
  const seen = new Set<number>(), todo: number[] = [];
  for (const p of g.pieces) { const s = segOf(p.id); if (s && from(s)) { seen.add(p.id); todo.push(p.id); } }
  while (todo.length) {
    const p = todo.pop()!;
    const s = segOf(p);
    if (s && to(s)) return true;
    const pc = g.pieces[p];
    for (const q of pc.kind === 1 ? [...pc.out, pc.to] : pc.out) if (q >= 0 && !seen.has(q)) { seen.add(q); todo.push(q); } // (a turn through a junction leads on to its lane: `to`)
  }
  return false;
}

describe('stacked roads in traffic', () => {
  const o = drySite(), Q = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  const lvl = (w: World, s: RSeg) => w.net.nodes.get(s.a)!.level;

  it('keeps each deck\'s traffic to itself until a ramp joins them', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(600, 0)), 'avenue', 0, 2);
    w.addRoad(straight(Q(600, 0), Q(900, 0)), 'avenue', 0);
    w.addRoad(straight(Q(900, -200), Q(900, 200)), 'avenue', 0);
    const deck = (k: number) => (s: RSeg) => s.type === 'avenue' && lvl(w, s) === k && w.net.pointAt(s, 0.5).x < o.x + 600;
    expect(reaches(w, deck(1), deck(0))).toBe(false);
    expect(reaches(w, deck(0), deck(1))).toBe(false);
    // A ramp from the upper deck's end down to the cross street (ramps are one-way: this one only goes down).
    w.addRoad(straight(Q(600, 0), Q(900, 120)), 'ramp', 1);
    expect(reaches(w, deck(1), deck(0))).toBe(true);
    expect(reaches(w, deck(0), deck(1))).toBe(false);
    // And one back up onto it.
    w.addRoad(straight(Q(900, -120), Q(600, 0)), 'ramp', 1);
    expect(reaches(w, deck(0), deck(1))).toBe(true);
  });

  it('builds no lots off an upper deck', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(400, 0)), 'street', 0, 3);
    for (const s of w.net.segs.values()) expect(hasAccess(s)).toBe(!s.deck);
  });

  it('survives a save and load', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(400, 0)), 'stroad', 0, 3);
    const w2 = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'sandbox', 0))) as SaveData, w2);
    const decks = (x: World) => [...x.net.segs.values()].map((s) => s.deck ?? 0).sort();
    expect(decks(w2)).toEqual(decks(w));
    expect(decks(w2)).toEqual([0, 1, 2]);
  });
});

describe('stacked roads online', () => {
  function run(w: World, player: string, cmd: Command) {
    w.plots!.as(player);
    const r = applyCommand(w, cmd);
    if (r.ok) w.commit();
    return r;
  }
  const setup = () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {};
    const p = w.plots!;
    expect(run(w, 'ann', { t: 'claim', plot: p.at({ x: -3750, y: 250 }) }).ok).toBe(true);
    p.pay('ann', 50_000_000);
    return w;
  };
  const street = (decks?: number): Command => ({ t: 'road', c: straight({ x: -3700, y: 100 }, { x: -3700, y: 400 }), type: 'avenue', level: 0, bridge: 'auto', ...(decks ? { decks } : {}) });

  it('builds a triple-decker, charges for each deck, and undoes all of it', () => {
    const one = setup(), cash1 = one.plots!.cash;
    expect(run(one, 'ann', street()).ok).toBe(true);
    const single = cash1 - one.plots!.cash;

    const w = setup(), segs = w.net.segs.size, cash = w.plots!.cash;
    const r = run(w, 'ann', street(3));
    if (!r.ok) throw new Error(r.text);
    expect(r.text).toMatch(/3 decks/);
    const mine = [...w.net.segs.values()].filter((s) => s.owner === 'ann');
    expect(new Set(mine.map((s) => w.net.nodes.get(s.a)!.level))).toEqual(new Set([0, 1, 2]));
    expect(cash - w.plots!.cash).toBeGreaterThan(single * 3); // (the upper decks cost more: they are elevated)
    expect(r.undo!()).toBeNull();
    expect(w.net.segs.size).toBe(segs);
    expect(w.plots!.cash).toBe(cash);
  });

  it('turns down stacks it can\'t build', () => {
    const w = setup();
    expect(run(w, 'ann', street(4)).text).toMatch(/At most 3/);
    expect(run(w, 'ann', { ...street(2), level: -1 } as Command).text).toMatch(/Tunnels/);
    expect(run(w, 'ann', { ...street(3), level: 3 } as Command).text).toMatch(/Too high/);
    expect(run(w, 'ann', street(1.5)).text).toMatch(/No such road/);
  });
});
