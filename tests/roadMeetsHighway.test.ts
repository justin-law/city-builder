import { describe, expect, it } from 'vitest';
import { bez, quadToCubic, straight, type Cubic, type V2 } from '../src/net/geometry';
import type { RoadTypeId } from '../src/net/roadTypes';
import type { Command } from '../src/online/commands';
import { applyShared } from '../src/online/shared';
import { pickUpLevel, roadLevelAt } from '../src/input/roadHeight';
import { snapToRoad } from '../src/input/squareUp';
import { World } from '../src/world/world';

/**
 * An ordinary road never joins a highway: wherever it crosses one, starts or ends on one, or runs past one of its
 * nodes, it passes over or under it. Only ramps join a highway (an interchange the player asks for, or a ramp drawn
 * by hand), and ordinary roads meet ramps only at the ramps' own ends.
 */
const P = (x: number, y: number): V2 => ({ x, y });
const SEPARATE = new Set<RoadTypeId>(['highway', 'ramp']);

/** A highway east–west through the origin, at `level` (0: on the ground, 1: raised). */
function highwayWorld(level = 0): World {
  const w = new World();
  w.addRoad(straight(P(-800, 0), P(800, 0)), 'highway', level);
  return w;
}

/** The highway and ramp pieces, by id: cutting one (a junction partway along it) changes this. */
const separate = (w: World) => [...w.net.segs.values()].filter((s) => SEPARATE.has(s.type)).map((s) => `${s.id}:${s.a}-${s.b}`).sort();

/**
 * Nodes where an ordinary road built since `before` meets a highway, or meets a ramp other than at a junction that was
 * already there (where a diamond's ramp comes down to a road).
 */
function joins(w: World, before: Set<number>, nodesBefore: Set<number>): string[] {
  const out: string[] = [];
  for (const s of w.net.segs.values()) {
    if (before.has(s.id) || SEPARATE.has(s.type)) continue;
    for (const n of [s.a, s.b]) {
      const at = w.net.segsAt(n);
      if (at.some((o) => o.type === 'highway')) out.push(`${s.type} ${s.id} joins a highway at node ${n}`);
      else if (at.some((o) => o.type === 'ramp') && !nodesBefore.has(n)) out.push(`${s.type} ${s.id} joins a ramp partway along at node ${n}`);
    }
  }
  return out;
}

/** Build a road the way the road tool does in single player, and say what it joined that it should not have. */
function draw(w: World, c: Cubic, type: RoadTypeId = 'street', level = 0) {
  const before = new Set(w.net.segs.keys()), nodesBefore = new Set(w.net.nodes.keys()), sep = separate(w);
  const made = w.addRoad(c, type, level);
  return { made, bad: joins(w, before, nodesBefore), cut: separate(w).join() !== sep.join() };
}

/** A point on one of the highway's carriageways (its middle line). */
function onCarriageway(w: World, x: number): V2 {
  const hit = w.net.nearestSeg(P(x, 30), 60, (s) => s.type === 'highway')!;
  return hit.pt;
}
/** A node partway along the highway (where two of its pieces meet), nearest x. */
function highwayNode(w: World, x: number) {
  const inner = [...w.net.nodes.values()].filter((n) => w.net.segsAt(n.id).length === 2 && w.net.segsAt(n.id).every((s) => s.type === 'highway'));
  expect(inner.length).toBeGreaterThan(0);
  return inner.sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
}

describe('an ordinary road never joins a highway (single player)', () => {
  for (const level of [0, 1]) {
    const where = level ? 'a raised highway' : 'a highway on the ground';
    it(`crosses ${where} straight across without a junction`, () => {
      const w = highwayWorld(level);
      const r = draw(w, straight(P(0, -200), P(0, 200)));
      expect(r.bad).toEqual([]);
      expect(r.cut).toBe(false);
      expect(r.made.length).toBeGreaterThan(0);
    });

    it(`crosses ${where} at a shallow angle without a junction`, () => {
      const w = highwayWorld(level);
      const r = draw(w, straight(P(-500, -25), P(500, 25)), 'avenue');
      expect(r.bad).toEqual([]);
      expect(r.cut).toBe(false);
    });

    it(`crosses ${where} on a curve without a junction`, () => {
      const w = highwayWorld(level);
      const r = draw(w, quadToCubic(P(-150, -220), P(260, 0), P(-150, 220)));
      expect(r.bad).toEqual([]);
      expect(r.cut).toBe(false);
    });

    it(`ends on ${where}'s carriageway without joining it`, () => {
      const w = highwayWorld(level);
      const end = onCarriageway(w, 40);
      const r = draw(w, straight(P(40, 200), end));
      expect(r.bad).toEqual([]);
      expect(r.cut).toBe(false);
      // (and starting on it, the other way round)
      const r2 = draw(w, straight(onCarriageway(w, -120), P(-120, 220)), 'stroad');
      expect(r2.bad).toEqual([]);
      expect(r2.cut).toBe(false);
    });

    it(`ends a few metres from one of ${where}'s nodes without joining it`, () => {
      const w = highwayWorld(level);
      const n = highwayNode(w, 100);
      for (const [dx, dy] of [[0, 0], [2, 1], [-3, 2], [1, -4]]) {
        const r = draw(w, straight(P(n.x + dx, n.y + dy + (n.y > 0 ? 250 : -250)), P(n.x + dx, n.y + dy)));
        expect(r.bad, `${dx},${dy}`).toEqual([]);
        expect(r.cut, `${dx},${dy}`).toBe(false);
      }
    });

    it(`crosses ${where} right through one of its nodes without a junction`, () => {
      const w = highwayWorld(level);
      const n = highwayNode(w, -60);
      const r = draw(w, straight(P(n.x - 150, n.y - 250), P(n.x + 150, n.y + 250)));
      expect(r.bad).toEqual([]);
      expect(r.cut).toBe(false);
    });
  }

  it('takes no height from a highway it starts on (it is not joining it)', () => {
    const w = highwayWorld(1);
    const p = onCarriageway(w, 0);
    expect(pickUpLevel(roadLevelAt(w, p, false, 0, 'street'), 0, false)).toBe(null);
    // (a highway carried on from there does take it, and so does a ramp)
    expect(pickUpLevel(roadLevelAt(w, p, false, 0, 'ramp'), 0, false)).toBe(1);
  });

  it('the road tool does not snap an ordinary road onto a highway, but does a ramp', () => {
    const w = highwayWorld(0);
    const n = highwayNode(w, 200), near = P(n.x + 4, n.y + 3);
    expect(snapToRoad(w.net, near, 'surface', 'street')).toEqual(near);
    expect(snapToRoad(w.net, near, 'surface', 'ramp')).toEqual({ x: n.x, y: n.y });
    const on = onCarriageway(w, 300), beside = P(on.x, on.y + 2);
    expect(snapToRoad(w.net, beside, 'surface', 'avenue')).toEqual(beside);
    // (an ordinary road still snaps onto another ordinary road)
    w.addRoad(straight(P(500, 100), P(500, 400)), 'street', 0);
    expect(snapToRoad(w.net, P(503, 250), 'surface', 'street').x).toBeCloseTo(500, 0);
  });

  it('still makes junctions between ordinary roads, and a hand-drawn ramp still joins the highway', () => {
    const w = highwayWorld(0);
    w.addRoad(straight(P(-300, 100), P(300, 100)), 'street', 0);
    w.addRoad(straight(P(0, 50), P(0, 300)), 'avenue', 0);
    const cross = [...w.net.nodes.values()].find((n) => Math.hypot(n.x, n.y - 100) < 1)!;
    expect(cross).toBeTruthy();
    expect(new Set(w.net.segsAt(cross.id).map((s) => s.type))).toEqual(new Set(['street', 'avenue']));
    // A ramp from the avenue onto the highway: one end on each.
    const hw = onCarriageway(w, 200);
    const made = w.addRoad(straight(P(0, 250), hw), 'ramp', 0);
    const ramp = w.net.segs.get(made[made.length - 1])!;
    const ends = [ramp.a, ramp.b].map((n) => w.net.segsAt(n).map((s) => s.type));
    expect(ends.some((t) => t.includes('highway'))).toBe(true);
  });
});

describe('an ordinary road never joins a ramp partway along it', () => {
  /** A raised highway with a diamond at an avenue across it (what the Connect tool builds when asked). */
  function diamond(): World {
    const w = highwayWorld(1);
    w.addRoad(straight(P(0, -600), P(0, 600)), 'avenue', 0);
    const plan = w.planInterchange('diamond', P(0, 0), false);
    expect(typeof plan).not.toBe('string');
    if (typeof plan !== 'string') w.buildInterchange(plan);
    expect([...w.net.segs.values()].filter((s) => s.type === 'ramp').length).toBeGreaterThanOrEqual(4);
    return w;
  }
  const rampMid = (w: World) => {
    const r = [...w.net.segs.values()].filter((s) => s.type === 'ramp').sort((a, b) => b.id - a.id)[0];
    return w.net.pointAt(r, 0.5);
  };

  it('a street crossing a ramp, or ending on its middle, passes it by', () => {
    const w = diamond(), m = rampMid(w);
    const r = draw(w, straight(P(m.x - 200, m.y + (m.y > 0 ? 150 : -150)), P(m.x + 200, m.y - (m.y > 0 ? 150 : -150))));
    expect(r.bad).toEqual([]);
    const r2 = draw(w, straight(P(m.x, m.y + (m.y > 0 ? 200 : -200)), m));
    expect(r2.bad).toEqual([]);
    expect(r2.cut).toBe(false);
  });

  it('a street ending where a ramp already comes down to the avenue still joins that junction', () => {
    const w = diamond();
    // (a node where a ramp meets the avenue: an at-grade junction already)
    const term = [...w.net.nodes.values()].find((n) => { const t = w.net.segsAt(n.id).map((s) => s.type); return t.includes('ramp') && t.includes('avenue'); })!;
    expect(term).toBeTruthy();
    const out = term.x >= 0 ? 1 : -1;
    const made = w.addRoad(straight(P(term.x + out * 250, term.y), P(term.x, term.y)), 'street', 0);
    const last = w.net.segs.get(made[made.length - 1])!;
    expect([last.a, last.b]).toContain(term.id);
  });
});

describe('an ordinary road never joins a highway (the shared world)', () => {
  const run = (w: World, cmd: Command, who = 'ann') => { const r = applyShared(w, cmd, who, 1000); if (r.ok) w.commit(); return r; };
  /** A raised highway drawn as the shared world draws it, with no ramps. */
  function shared(): World {
    const w = new World();
    const r = run(w, { t: 'road', c: straight(P(-700, 0), P(-350, 0)), then: [straight(P(-350, 0), P(0, 0)), straight(P(0, 0), P(350, 0)), straight(P(350, 0), P(700, 0))], type: 'highway', level: 1, bridge: 'auto', ramps: 'bridge' });
    expect(r.ok, r.text).toBe(true);
    return w;
  }
  const street = (c: Cubic, then: Cubic[] = []): Command => ({ t: 'road', c, ...(then.length ? { then } : {}), type: 'street', level: 0, bridge: 'auto' });
  function send(w: World, cmd: Command) {
    const before = new Set(w.net.segs.keys()), nodesBefore = new Set(w.net.nodes.keys()), sep = separate(w);
    const r = run(w, cmd);
    expect(r.ok, r.text).toBe(true);
    return { bad: joins(w, before, nodesBefore), cut: separate(w).join() !== sep.join() };
  }

  it('a street across it, at a shallow angle, and on a curve', () => {
    const w = shared();
    for (const [c, ...then] of [[straight(P(40, -180), P(40, 180))], [straight(P(-450, -30), P(-150, -10)), straight(P(-150, -10), P(150, 10)), straight(P(150, 10), P(450, 30))], [quadToCubic(P(400, -160), P(520, 0), P(400, 160))]]) {
      const r = send(w, street(c, then));
      expect(r.bad).toEqual([]);
      expect(r.cut).toBe(false);
    }
  });

  it('a stroke of pieces whose joint lands on a carriageway', () => {
    const w = shared();
    const on = onCarriageway(w, -100);
    const r = send(w, street(straight(P(-100, -250), on), [straight(on, P(-100, 250))]));
    expect(r.bad).toEqual([]);
    expect(r.cut).toBe(false);
  });

  it('a street ending on a carriageway, or on one of its nodes', () => {
    const w = shared();
    const r = send(w, street(straight(P(150, 250), onCarriageway(w, 150))));
    expect(r.bad).toEqual([]);
    expect(r.cut).toBe(false);
    const n = highwayNode(w, -250);
    const r2 = send(w, street(straight(P(n.x + 1, n.y + (n.y > 0 ? 260 : -260)), P(n.x + 1, n.y))));
    expect(r2.bad).toEqual([]);
    expect(r2.cut).toBe(false);
  });

  it('crossing right through one of its nodes', () => {
    const w = shared();
    const n = highwayNode(w, 300);
    const mid = bez(straight(P(n.x - 80, n.y - 160), P(n.x + 80, n.y + 160)), 0.5);
    expect(Math.hypot(mid.x - n.x, mid.y - n.y)).toBeLessThan(0.01);
    const r = send(w, street(straight(P(n.x - 80, n.y - 160), P(n.x + 80, n.y + 160))));
    expect(r.bad).toEqual([]);
    expect(r.cut).toBe(false);
  });
});
