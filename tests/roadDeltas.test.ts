import { afterAll, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { indexNet, rampSide, throughHighway } from '../src/net/shape';
import { RoadNetwork, type NetSnapshot } from '../src/net/network';
import type { RoadTypeId } from '../src/net/roadTypes';
import { applyJunctionDelta, applyNetDelta, indexSnapshot, junctionCheck, junctionDelta, netCheck, netDelta, segOrderCheck, type Junctions, type NetDelta } from '../src/online/interest';
import { PlaneConnection, splitId } from '../src/online/planeConnection';
import { roadParts } from '../src/render/roadMesh';
import { Streetlights } from '../src/render/streetlights';
import { setMap } from '../src/world/maps';
import { cell, placement, windowAt } from '../src/world/plane';
import { World } from '../src/world/world';

/** A world with some of every kind of thing an edit can come next to, and the steps a server would send for edits to it. */
function city(): World {
  const w = new World();
  w.addRoad(straight({ x: -600, y: 0 }, { x: 600, y: 0 }), 'avenue', 0);
  for (const x of [-400, -100, 200, 500]) w.addRoad(straight({ x, y: -300 }, { x, y: 300 }), 'street', 0);
  w.addRoad(straight({ x: -700, y: 500 }, { x: 700, y: 500 }), 'highway', 2);
  w.addRoad(straight({ x: -100, y: 300 }, { x: 0, y: 500 }), 'ramp', 0);
  return w;
}

/** Each edit in turn, on a world as a server has it. */
const EDITS: ((w: World) => void)[] = [
  (w) => { w.addRoad(straight({ x: -300, y: 50 }, { x: -280, y: 270 }), 'street', 0); }, // on its own, a dead end
  (w) => { w.addRoad(straight({ x: -100, y: 150 }, { x: 200, y: 150 }), 'street', 0); }, // cuts two streets in two
  (w) => { w.net.setLanes([...w.net.segs.keys()][0], 3); },
  (w) => { w.net.removeSeg([...w.net.segs.keys()][2]); },
  (w) => { w.addRoad(straight({ x: 500, y: 300 }, { x: 650, y: 500 }), 'ramp', 0); }, // beside the highway
  (w) => { for (const id of [...w.net.segs.keys()].filter((k) => w.net.segs.get(k)!.type === 'ramp').slice(0, 1)) w.net.removeSeg(id); },
];

/** The server's side of it: each edit as a delta on the one before. */
function* revisions(w: World): Generator<NetDelta> {
  let snap = w.net.snapshot(), idx = indexSnapshot(snap);
  for (const edit of EDITS) {
    edit(w);
    const now = w.net.snapshot(), next = indexSnapshot(now);
    yield netDelta(idx, now, next);
    snap = now; idx = next;
  }
}

const same = (a: NetSnapshot, b: NetSnapshot) => expect(JSON.stringify(a)).toBe(JSON.stringify(b));
const sigs = (parts: ReturnType<typeof roadParts>) => new Map([...parts].map(([k, p]) => [k, p.sig]));

describe('road changes from the server, applied to the network in place', () => {
  afterAll(() => { setMap('region'); });

  it('comes to the same network as making it again from a snapshot, in the same order', () => {
    setMap('region');
    const w = city();
    const held = RoadNetwork.fromSnapshot(w.net.snapshot());
    let version = 100, mirror = w.net.snapshot();
    for (const d of revisions(w)) {
      mirror = applyNetDelta(mirror, [d]);
      const fresh = RoadNetwork.fromSnapshot(mirror);
      held.segsIn(-2000, -2000, 2000, 2000); // (so the grid has been made, and has to be kept up)
      held.applyEdits([d], ++version);
      same(held.snapshot(), fresh.snapshot());
      expect(held.version).toBe(version);
      expect(segOrderCheck(held.segs.keys(), held.segs.size)).toBe(netCheck(w.net.snapshot()));
      // The same answers to what is asked of it.
      for (const n of fresh.nodes.keys()) expect(held.segsAt(n).map((s) => s.id)).toEqual(fresh.segsAt(n).map((s) => s.id));
      for (const [x, y] of [[-100, 150], [200, 0], [-300, 200], [600, 450]]) {
        expect(held.segsIn(x - 60, y - 60, x + 60, y + 60).map((s) => s.id)).toEqual(fresh.segsIn(x - 60, y - 60, x + 60, y + 60).map((s) => s.id));
      }
    }
  });

  it('says which roads may look different, or that it can\'t say', () => {
    setMap('region');
    const w = city();
    const held = RoadNetwork.fromSnapshot(w.net.snapshot());
    held.version = 5;
    expect(held.changedSince(5)!.size).toBe(0);
    expect(held.changedSince(4)).toBeNull();
    const steps = revisions(w), a = steps.next().value as NetDelta, b = steps.next().value as NetDelta;
    held.applyEdits([a], 6);
    held.applyEdits([b], 7);
    const one = held.changedSince(6)!, both = held.changedSince(5)!;
    expect(one.size).toBeGreaterThan(0);
    expect(both.size).toBeGreaterThanOrEqual(one.size);
    expect(both.size).toBeLessThan(held.segs.size + a.segs.length + b.segs.length + 1);
    for (const s of b.segs) expect(one.has(s.id)).toBe(true);
    expect(held.changedSince(3)).toBeNull();
    // (any other change, and it can't say)
    held.setLanes([...held.segs.keys()][0], 3);
    expect(held.changedSince(6)).toBeNull();
  });

  it('draws the same roads, keeping what it worked out, as working them all out again', () => {
    setMap('region');
    const w = city();
    const held = RoadNetwork.fromSnapshot(w.net.snapshot());
    held.version = 1;
    roadParts(held.snapshot(), held);
    let version = 1;
    for (const d of revisions(w)) {
      held.applyEdits([d], ++version);
      const kept = roadParts(held.snapshot(), held), fresh = roadParts(held.snapshot());
      expect(sigs(kept)).toEqual(sigs(fresh));
      for (const [k, part] of kept) {
        const mine = part.build(), theirs = fresh.get(k)!.build();
        mine.forEach((g, i) => expect([...(g.getAttribute('position')?.array ?? [])]).toEqual([...(theirs[i].getAttribute('position')?.array ?? [])]));
      }
    }
  });

  it('reaches every road an edit can change the look of, whatever the edit and wherever it is', () => {
    setMap('region');
    // A highway in pieces with ramps off it: a ramp's look goes by the piece it runs beside and the piece after that.
    const nodes: [number, number][] = [[-700, 500], [0, 500], [350, 500], [700, 500], [1000, 500], [120, 720], [470, 720], [120, 1000], [470, 1000], [-200, 1000], [800, 1000]];
    const roads: [number, number, RoadTypeId, number][] = [[1, 2, 'highway', 3], [2, 3, 'highway', 3], [3, 4, 'highway', 3], [4, 5, 'highway', 3], [2, 6, 'ramp', 1], [3, 7, 'ramp', 1], [6, 8, 'street', 2], [7, 9, 'street', 2], [10, 8, 'avenue', 4], [8, 9, 'avenue', 4], [9, 11, 'avenue', 4]];
    const at = (id: number) => { const [x, y] = nodes[id - 1]; return { x, y }; };
    const base: NetSnapshot = {
      nodes: nodes.map(([x, y], k) => ({ id: k + 1, x, y, level: 0 })),
      segs: roads.map(([a, b, type, lanes], k) => { const c = straight(at(a), at(b)); return { id: 100 + k, a, b, c1: c.p1, c2: c.p2, type, lanes }; }),
    };
    const baseIdx = indexSnapshot(base);
    // (make sure it is the layout that is meant: the first ramp runs beside a piece of highway with another after it)
    const ctx = indexNet(base), ramp = base.segs[4], beside = rampSide(ctx, ramp, 2);
    expect(beside?.h.id).toBe(101);
    expect(beside?.side).not.toBe(0);
    expect(throughHighway(ctx, 3)?.map((s) => s.id)).toEqual([101, 102]);
    const tryIt = (edit: (s: NetSnapshot) => void) => {
      const held = RoadNetwork.fromSnapshot(base);
      held.version = 1;
      roadParts(held.snapshot(), held);
      const after = JSON.parse(JSON.stringify(base)) as NetSnapshot;
      edit(after);
      held.applyEdits([netDelta(baseIdx, after, indexSnapshot(after))], 2);
      expect(sigs(roadParts(held.snapshot(), held))).toEqual(sigs(roadParts(RoadNetwork.fromSnapshot(after).snapshot())));
    };
    for (const n of base.nodes) tryIt((s) => { const q = s.nodes.find((o) => o.id === n.id)!; q.x += 6; q.y -= 4; });
    for (const g of base.segs) {
      tryIt((s) => { s.segs.find((o) => o.id === g.id)!.lanes += 1; });
      tryIt((s) => { s.segs.splice(s.segs.findIndex((o) => o.id === g.id), 1); });
    }
  });

  it('puts the lamps in the same places, keeping what it worked out', () => {
    setMap('region');
    const w = city();
    const held = RoadNetwork.fromSnapshot(w.net.snapshot());
    held.version = 1;
    const lights = new Streetlights(), whole = new Streetlights();
    const matrices = (l: Streetlights) => { const out = (l as unknown as { lit: { poles: { count: number; instanceMatrix: { array: ArrayLike<number> } } }[] }).lit.flatMap(({ poles: m }) => Array.from(m.instanceMatrix.array).slice(0, m.count * 16)); expect(out.length).toBeGreaterThan(0); return out; };
    lights.update(held.snapshot(), held);
    let version = 1;
    for (const d of revisions(w)) {
      held.applyEdits([d], ++version);
      lights.update(held.snapshot(), held);
      whole.update(held.snapshot());
      expect(matrices(lights)).toEqual(matrices(whole));
    }
  });
});

describe('junctions as changes', () => {
  const A: Junctions = { nodes: [1, 2, 3, 4], control: [0, 2, 0, 2], heads: [1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4], counts: [0, 2, 0, 1] };

  it('has nothing to send when nothing changed, whatever the arrays', () => {
    expect(junctionDelta(A, { ...A, nodes: [...A.nodes], heads: [...A.heads] })).toBeNull();
  });

  it('sends only the changed ones, and comes to the same list and check', () => {
    // 2 loses its signals, 3 gets some, 1 is gone, 5 is new: 4's heads move along the list but aren't sent.
    const B: Junctions = { nodes: [2, 3, 4, 5], control: [0, 2, 2, 0], heads: [3, 3, 3, 3, 4, 4, 4, 4], counts: [0, 1, 1, 0] };
    const d = junctionDelta(A, B)!;
    expect(d.gone).toEqual([1]);
    expect(d.set.map((r) => r.node)).toEqual([2, 3, 5]);
    const got = applyJunctionDelta(A, d);
    expect(got).toEqual(B);
    expect(junctionCheck(got)).toBe(junctionCheck(B));
  });

  it('notices a list out of step', () => {
    expect(junctionCheck({ ...A, nodes: [2, 1, 3, 4] })).not.toBe(junctionCheck(A));
  });
});

describe('a road taken away and put back between two updates', () => {
  it('goes to the end of the roads a browser holds too, as it has on the server', () => {
    // (an edit refused part way, or undone at once, puts back the roads it cut: the same pieces, with the same numbers, but
    // now last in the server's order, which is the order of the road speeds it sends)
    const w = city(), was = w.net.snapshot(), before = indexSnapshot(was);
    const [first, second] = [...w.net.segs.values()];
    for (const s of [first, second]) { w.net.segs.delete(s.id); w.net.segs.set(s.id, s); }
    w.addRoad(straight({ x: -300, y: 50 }, { x: -280, y: 270 }), 'street', 0);
    const now = w.net.snapshot(), d = netDelta(before, now, indexSnapshot(now));
    const held = applyNetDelta(was, [d]);
    expect(held.segs.map((s) => s.id)).toEqual(now.segs.map((s) => s.id));
    expect(netCheck(held)).toBe(netCheck(now));
    // (and the roads kept up to date in place, as the game does: RoadNetwork.applyEdits)
    const net = RoadNetwork.fromSnapshot(was);
    net.version = 1;
    net.applyEdits([d], 2);
    expect([...net.segs.keys()]).toEqual(now.segs.map((s) => s.id));
    // Nothing moved: nothing said.
    const same = netDelta(indexSnapshot(now), now, indexSnapshot(now));
    expect(same.segs.length + same.segsGone.length + same.nodes.length + same.nodesGone.length).toBe(0);
  });
});

describe('road changes on the plane', () => {
  afterAll(() => { setMap('region'); });

  /** Two cells' worth of a PlaneConnection, without the sockets. */
  function plane(west: NetSnapshot, east: NetSnapshot) {
    const c0 = cell(0, 0), c1 = cell(0, 1), win = windowAt({ x: 0, y: 0 });
    const link = (c: typeof c0, slot: number, net: NetSnapshot) => ({ cell: c, id: `${c.row}:${c.col}`, slot, m: placement(c, win), net, leftAt: 0, routes: [] });
    const links = [link(c0, 1, west), link(c1, 2, east)];
    const p = Object.create(PlaneConnection.prototype) as Record<string, unknown>;
    p.links = new Map(links.map((l) => [l.id, l]));
    return { p: p as unknown as { composedNet(): NetSnapshot; composedEdits(l: unknown, d: NetDelta[]): NetDelta[] | null }, links };
  }

  it('comes to what putting the cells together again would, in the cells\' order', () => {
    setMap('region');
    const w = city(), other = city(), { p, links } = plane(w.net.snapshot(), other.net.snapshot());
    const held = RoadNetwork.fromSnapshot(p.composedNet());
    let version = 1;
    held.version = 1;
    // Edits in the first of the two cells: its new roads go between its old ones and the second cell's.
    for (const d of revisions(w)) {
      links[0].net = applyNetDelta(links[0].net, [d]);
      const edits = p.composedEdits(links[0], [d])!;
      expect(edits).not.toBeNull();
      held.applyEdits(edits, ++version, (k) => splitId(k).slot);
      same(held.snapshot(), RoadNetwork.fromSnapshot(p.composedNet()).snapshot());
    }
  });

  it('puts the cells together again for a change on the border, or in a cell gone from the window', () => {
    setMap('region');
    const w = city(), other = city(), { p, links } = plane(w.net.snapshot(), other.net.snapshot());
    p.composedNet();
    const edge = { ...w.net.snapshot().nodes[0], id: 99999, border: true as const };
    expect(p.composedEdits(links[0], [{ nodes: [edge], segs: [], nodesGone: [], segsGone: [] }])).toBeNull();
    (links[0] as { leftAt: number }).leftAt = 1;
    expect(p.composedEdits(links[0], [{ nodes: [], segs: [], nodesGone: [], segsGone: [] }])).toBeNull();
  });
});
