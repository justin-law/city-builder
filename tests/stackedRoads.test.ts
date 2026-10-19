import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { buildLaneGraph } from '../src/net/lanes';
import type { RSeg } from '../src/net/network';
import { canStack, hasAccess, ROAD_TYPES, stackError, type RoadTypeId } from '../src/net/roadTypes';
import { LINK_MIN, stackBlocked } from '../src/world/stackLinks';
import { bez, closest } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { World } from '../src/world/world';
import { buildRoadGeometry } from '../src/render/roadMesh';
import { drySite } from '../scripts/lab/scenarios';

const levelsOf = (w: World, segs: RSeg[]) => [...new Set(segs.map((s) => w.net.nodes.get(s.a)!.level))].sort();

describe('stacked roads', () => {
  for (const type of (Object.keys(ROAD_TYPES) as RoadTypeId[]).filter(canStack)) {
    for (const decks of [2, 3]) {
      it(`builds a ${decks}-deck ${type}, each deck on its own level and its own nodes, coming down at the ends`, () => {
        const w = new World();
        const base = type === 'highway' ? 1 : 0;
        const ids = w.addStacked(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), type, base, decks);
        // (merge pieces bring the upper decks down at the ends, and links join them: see below)
        const merges = ids.map((id) => w.net.segs.get(id)!).filter((s) => s.merge);
        expect(merges).toHaveLength((decks - 1) * 2 * (type === 'highway' ? 2 : 1)); // (each upper deck, each end, each carriageway)
        for (const m of merges) expect(Math.min(w.net.nodes.get(m.a)!.level, w.net.nodes.get(m.b)!.level)).toBe(base);
        const segs = ids.map((id) => w.net.segs.get(id)!).filter((s) => !s.link && !s.merge);
        expect(levelsOf(w, segs)).toEqual(Array.from({ length: decks }, (_, k) => base + k));
        for (const s of segs) {
          const a = w.net.nodes.get(s.a)!, b = w.net.nodes.get(s.b)!;
          expect(a.level).toBe(b.level); // (no deck dives to meet another)
          expect(s.deck ?? 0).toBe(a.level - base);
        }
        // No node is shared between decks along the way: each is a road of its own.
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
    w.addStacked(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0, 2);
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

  it('lets traffic from the road beyond onto every deck at the end of a stack, and off again', () => {
    const w = new World();
    w.addRoad(straight(Q(-300, 0), Q(0, 0)), 'avenue', 0);
    w.addStacked(straight(Q(0, 0), Q(600, 0)), 'avenue', 0, 3);
    w.addRoad(straight(Q(600, 0), Q(900, 0)), 'avenue', 0);
    const flat = (k: number) => (s: RSeg) => s.type === 'avenue' && !s.merge && lvl(w, s) === k && w.net.nodes.get(s.b)!.level === k && w.net.pointAt(s, 0.5).x > o.x && w.net.pointAt(s, 0.5).x < o.x + 600;
    const west = (s: RSeg) => w.net.pointAt(s, 0.5).x < o.x - 1, east = (s: RSeg) => w.net.pointAt(s, 0.5).x > o.x + 601;
    for (const k of [0, 1, 2]) {
      expect(reaches(w, west, flat(k))).toBe(true);
      expect(reaches(w, flat(k), east)).toBe(true);
      expect(reaches(w, east, flat(k))).toBe(true);
      expect(reaches(w, flat(k), west)).toBe(true);
    }
    // No ramp was needed for it.
    expect([...w.net.segs.values()].filter((s) => s.type === 'ramp')).toHaveLength(0);
  });

  it('carries the decks straight on where another stack is drawn on from the end', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(500, 0)), 'avenue', 0, 2);
    w.addStacked(straight(Q(500, 0), Q(1000, 0)), 'avenue', 0, 2);
    const joint = [...w.net.nodes.values()].filter((n) => Math.hypot(n.x - o.x - 500, n.y - o.y) < 1);
    expect(joint.map((n) => n.level).sort()).toEqual([0, 1]);
    for (const n of joint) expect(w.net.segsAt(n.id).filter((s) => !s.merge)).toHaveLength(2);
    // Only the outer ends come down: one merge piece at each.
    const merges = [...w.net.segs.values()].filter((s) => s.merge);
    expect(merges).toHaveLength(2);
    expect(merges.every((m) => Math.abs(w.net.pointAt(m, 0.5).x - o.x - 500) > 300)).toBe(true);
  });

  it('keeps the road surface on the road where the decks come down', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(800, 0)), 'highway', 1, 3);
    const g = buildRoadGeometry(w.net.snapshot());
    g.computeBoundingBox();
    const b = g.boundingBox!;
    expect(b.min.x).toBeGreaterThan(o.x - 80);
    expect(b.max.x).toBeLessThan(o.x + 880);
    expect(Math.max(Math.abs(-b.min.z - o.y), Math.abs(-b.max.z - o.y))).toBeLessThan(80);
  });

  it('builds no lots off an upper deck', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(400, 0)), 'street', 0, 3);
    for (const s of w.net.segs.values()) expect(hasAccess(s)).toBe(!s.deck);
  });

  it('survives a save and load', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(400, 0)), 'avenue', 0, 3);
    const w2 = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'sandbox', 0))) as SaveData, w2);
    const decks = (x: World) => [...x.net.segs.values()].map((s) => s.deck ?? 0).sort();
    expect(decks(w2)).toEqual(decks(w));
    expect(new Set(decks(w2))).toEqual(new Set([0, 1, 2]));
    expect([...w2.net.segs.values()].filter((s) => s.merge)).toHaveLength(4);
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

describe('which roads stack', () => {
  it('stacks streets, avenues and highways only', () => {
    expect((Object.keys(ROAD_TYPES) as RoadTypeId[]).filter(canStack).sort()).toEqual(['avenue', 'highway', 'street']);
    expect(stackError(0, 2, 'stroad')).toMatch(/Only streets, avenues and highways/);
    expect(stackError(0, 2, 'ramp')).toMatch(/Only streets, avenues and highways/);
    expect(stackError(0, 1, 'stroad')).toBeNull(); // (one deck: any road)
    expect(stackError(0, 3, 'avenue')).toBeNull();
  });
});

describe('links between decks', () => {
  const o = drySite(), Q = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  const lvl = (w: World, s: RSeg) => w.net.nodes.get(s.a)!.level;
  const links = (w: World) => [...w.net.segs.values()].filter((s) => s.link);
  /** Every link lies within its road: each point of it is on a deck of the road, inside the deck's edges. */
  const inside = (w: World) => {
    for (const l of links(w)) {
      const c = w.net.cubic(l);
      for (let t = 0; t <= 1; t += 0.1) {
        const p = bez(c, t);
        const decks = [...w.net.segs.values()].filter((s) => !s.link && s.type !== 'ramp');
        const d = Math.min(...decks.map((s) => closest(w.net.cubic(s), p).d - w.net.halfWidth(s)));
        expect(d).toBeLessThan(0);
      }
    }
  };

  it('lets a highway\'s traffic change deck with no ramp beside it', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(800, 0)), 'highway', 1, 2);
    expect(links(w)).toHaveLength(4); // (each carriageway: one up, one down)
    expect(links(w).every((l) => l.lanes === 1 && l.type === 'ramp')).toBe(true);
    inside(w);
    const east = (k: number) => (s: RSeg) => s.type === 'highway' && lvl(w, s) === k && w.net.nodes.get(s.b)!.x > w.net.nodes.get(s.a)!.x;
    const west = (k: number) => (s: RSeg) => s.type === 'highway' && lvl(w, s) === k && w.net.nodes.get(s.b)!.x < w.net.nodes.get(s.a)!.x;
    for (const way of [east, west]) {
      expect(reaches(w, way(1), way(2))).toBe(true);
      expect(reaches(w, way(2), way(1))).toBe(true);
    }
    // No ramp of any other kind was built.
    expect([...w.net.segs.values()].filter((s) => s.type === 'ramp' && !s.link)).toHaveLength(0);
  });

  it('gives a triple-decker links between each pair of decks', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(1500, 0)), 'highway', 1, 3); // (long enough for links between the top two, past where they come down)
    const pairs = new Set(links(w).map((l) => [lvl(w, l), w.net.nodes.get(l.b)!.level].sort().join('-')));
    expect([...pairs].sort()).toEqual(['1-2', '2-3']);
  });

  it('links an avenue\'s decks once it has more than two lanes each way, and unlinks them when narrowed', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(700, 0)), 'avenue', 0, 2);
    expect(links(w)).toHaveLength(0); // (two lanes each way: ramps join the decks)
    const ground = [...w.net.segs.values()].find((s) => !s.deck)!;
    const ch = w.laneChange(ground.id, 1);
    if ('error' in ch) throw new Error(ch.error);
    expect(ch.segs.length).toBe([...w.net.segs.values()].filter((s) => !s.link).length); // (every deck of it, the pieces coming down at the ends too)
    ch.apply();
    expect(links(w)).toHaveLength(4); // (each way: one up, one down)
    inside(w);
    expect([...w.net.segs.values()].filter((s) => s.type === 'avenue').every((s) => s.lanes === 3)).toBe(true);
    const deck = (k: number) => (s: RSeg) => s.type === 'avenue' && lvl(w, s) === k;
    expect(reaches(w, deck(0), deck(1))).toBe(true);
    expect(reaches(w, deck(1), deck(0))).toBe(true);
    expect(ch.undo()).toBeNull();
    expect(links(w)).toHaveLength(0);
    expect([...w.net.segs.values()].every((s) => s.lanes === 2)).toBe(true);
    expect([...w.net.segs.values()].every((s) => s.lanes === 2 || s.link)).toBe(true);
  });

  it('keeps short stacks and single-lane streets plain', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(LINK_MIN - 20, 0)), 'highway', 1, 2);
    w.addStacked(straight(Q(0, 600), Q(800, 600)), 'street', 0, 2);
    expect(links(w)).toHaveLength(0);
  });

  it('survives a save and load', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(800, 0)), 'highway', 1, 2);
    const w2 = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'sandbox', 0))) as SaveData, w2);
    expect(links(w2)).toHaveLength(4);
    expect(links(w2).every((l) => !!l.port?.a && !!l.port?.b)).toBe(true);
  });
});

describe('adding decks knocks nothing down', () => {
  function run(w: World, player: string, cmd: Command) {
    w.plots!.as(player);
    const r = applyCommand(w, cmd);
    if (r.ok) w.commit();
    return r;
  }

  it('stacks decks on a street lined with houses, and refuses one drawn through them', () => {
    const w = new World();
    buildRegion(w);
    w.unlocks = {};
    w.zoningRules = 'open';
    const p = w.plots!;
    expect(run(w, 'ann', { t: 'claim', plot: p.at({ x: -3750, y: 250 }) }).ok).toBe(true);
    p.pay('ann', 50_000_000);
    const street: Command = { t: 'road', c: straight({ x: -3750, y: 0 }, { x: -3750, y: 400 }), type: 'street', level: 0, bridge: 'auto' };
    expect(run(w, 'ann', street).ok).toBe(true);
    expect(run(w, 'ann', { t: 'zone', p: { x: -3750, y: 200 }, zone: 'res-low' }).ok).toBe(true);
    expect(run(w, 'ann', { t: 'subdivide', p: { x: -3750, y: 200 } }).text).toMatch(/houses built/);
    const houses = () => [...w.buildings.values()].filter((b) => b.kind === 'house').map((b) => b.id).sort().join();
    const before = houses();
    expect(before.length).toBeGreaterThan(0);
    // A second and third deck on the street: every house stays.
    const r = run(w, 'ann', { ...street, decks: 3 } as Command);
    if (!r.ok) throw new Error(r.text);
    expect(houses()).toBe(before);
    expect(new Set([...w.net.segs.values()].filter((s) => Math.abs(w.net.nodes.get(s.a)!.x + 3750) < 1 && Math.abs(w.net.nodes.get(s.b)!.x + 3750) < 1).map((s) => w.net.nodes.get(s.a)!.level))).toEqual(new Set([0, 1, 2]));
    // A double-decker drawn across the houses is turned down, not built over them.
    const across = run(w, 'ann', { t: 'road', c: straight({ x: -3850, y: 120 }, { x: -3650, y: 120 }), type: 'street', level: 0, bridge: 'auto', decks: 2 });
    expect(across.ok).toBe(false);
    expect(across.text).toMatch(/knocks nothing down/);
    expect(houses()).toBe(before);
    // Stroads are single-deck.
    expect(run(w, 'ann', { t: 'road', c: straight({ x: -3900, y: 50 }, { x: -3900, y: 450 }), type: 'stroad', level: 0, bridge: 'auto', decks: 2 }).text).toMatch(/Only streets, avenues and highways/);
  });

  it('says why', () => {
    expect(stackBlocked(0)).toBeNull();
    expect(stackBlocked(2)).toMatch(/2 buildings stand in its way/);
  });
});

describe('stacked avenues: lanes and links (regressions)', () => {
  const o = drySite(), Q = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  const links = (w: World) => [...w.net.segs.values()].filter((s) => s.link);
  const decks = (w: World) => [...w.net.segs.values()].filter((s) => !s.link);
  const change = (w: World, d: 1 | -1, pick = 0) => {
    const s = decks(w).filter((x) => !x.deck)[pick] ?? decks(w)[0];
    const ch = w.laneChange(s.id, d);
    if ('error' in ch) throw new Error(ch.error);
    ch.apply();
    return ch;
  };

  it('keeps the road surface on the road through + Lane and - Lane (it used to run off the map at the links)', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(700, 0)), 'avenue', 0, 2);
    for (const d of [1, -1, -1, 1, 1] as const) {
      change(w, d);
      const g = buildRoadGeometry(w.net.snapshot());
      g.computeBoundingBox();
      const b = g.boundingBox!;
      expect(b.min.x).toBeGreaterThan(o.x - 50);
      expect(b.max.x).toBeLessThan(o.x + 750);
      expect(Math.max(Math.abs(-b.min.z - o.y), Math.abs(-b.max.z - o.y))).toBeLessThan(50);
    }
  });

  it('changes lanes on every deck, all along the road, whichever piece is clicked', () => {
    const w = new World();
    w.addStacked(straight(Q(0, 0), Q(1300, 0)), 'avenue', 0, 3);
    change(w, 1);
    const linked = links(w).length;
    expect(new Set(links(w).map((l) => [w.net.nodes.get(l.a)!.level, w.net.nodes.get(l.b)!.level].sort().join('-')))).toEqual(new Set(['0-1', '1-2']));
    expect(new Set(decks(w).map((s) => s.lanes))).toEqual(new Set([3]));
    change(w, -1, 2); // (a piece in the middle, between links)
    expect(new Set(decks(w).map((s) => s.lanes))).toEqual(new Set([2]));
    expect(links(w)).toHaveLength(0);
    expect(decks(w).filter((s) => !s.merge)).toHaveLength(3); // (the pieces the links cut the decks into are one road again)
    change(w, 1, 0);
    expect(links(w).length).toBe(linked); // (and it links again when widened again)
  });

  it('gives decks added along a widened avenue its lanes', () => {
    const w = new World();
    w.addRoad(straight(Q(0, 0), Q(700, 0)), 'avenue', 0);
    change(w, 1);
    w.addStacked(straight(Q(0, 0), Q(700, 0)), 'avenue', 0, 2);
    expect(new Set(decks(w).map((s) => s.lanes))).toEqual(new Set([3]));
    expect(links(w)).toHaveLength(4);
  });
});
