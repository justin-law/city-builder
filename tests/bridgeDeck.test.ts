import { describe, expect, it } from 'vitest';
import { LEVEL_H } from '../src/config';
import { bridgeLift, type BridgeStyle } from '../src/net/bridges';
import { closest, straight } from '../src/net/geometry';
import { RoadNetwork, type RSeg } from '../src/net/network';
import { rampEndNode } from '../src/net/rampJoin';
import { indexNet, segShape } from '../src/net/shape';
import { planConnection } from '../src/world/autoInterchange';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

/** One bridge of one piece along y = 0, from x = 0 to x = len. */
function oneBridge(len = 1200, style: BridgeStyle = 'suspension', type: RSeg['type'] = 'avenue') {
  const net = new RoadNetwork();
  const [id] = net.addRoad(straight({ x: 0, y: 0 }, { x: len, y: 0 }), type, 0);
  net.setBridge(id, style);
  return { net, id };
}

/** The deck's height at x, read from whichever piece of the road along y = 0 is there. */
function deckAt(net: RoadNetwork, x: number): number {
  for (const s of net.segs.values()) {
    if (!s.bridge) continue;
    const c = net.cubic(s), a = c.p0.x, b = c.p3.x;
    if (Math.abs(c.p0.y) > 0.01 || Math.abs(c.p3.y) > 0.01 || x < Math.min(a, b) || x > Math.max(a, b)) continue;
    return net.levelAt(s, (x - a) / (b - a)) * LEVEL_H;
  }
  throw new Error(`no deck at ${x}`);
}

const along = (len: number, step = 5) => Array.from({ length: Math.floor(len / step) + 1 }, (_, k) => k * step);
/** How many times a run of heights turns from rising to falling or back: a bridge goes up and comes down, once. */
function turns(hs: number[]): number {
  let n = 0, was = 0;
  for (let i = 1; i < hs.length; i++) {
    const d = hs[i] - hs[i - 1];
    if (Math.abs(d) < 1e-3) continue;
    if (was && Math.sign(d) !== was) n++;
    was = Math.sign(d);
  }
  return n;
}

describe('a bridge cut into pieces is still one bridge', () => {
  it('keeps the deck as it was when a piece is cut, wherever the cut', () => {
    const { net, id } = oneBridge(), xs = along(1200), before = xs.map((x) => deckAt(net, x));
    expect(Math.max(...before)).toBeCloseTo(16, 5);
    for (const x of [25, 300, 700, 1190]) {
      const hit = net.nearestSeg({ x, y: 0 }, 0, (s) => !!s.bridge)!;
      net.splitSeg(hit.seg.id, hit.t);
    }
    void id;
    expect([...net.segs.values()].length).toBe(5);
    xs.forEach((x, i) => expect(deckAt(net, x)).toBeCloseTo(before[i], 1));
    expect(turns(xs.map((x) => deckAt(net, x)))).toBe(1);
  });

  it('leaves a bridge of one piece exactly as it was', () => {
    const { net, id } = oneBridge(800, 'truss'), s = net.segs.get(id)!;
    for (const t of [0, 0.02, 0.05, 0.3, 0.5, 0.9, 1]) expect(net.levelAt(s, t) * LEVEL_H).toBeCloseTo(bridgeLift('truss', 0, t, 800), 5);
  });

  it('brings a road joined to the deck up to the deck, and the deck stays where it is', () => {
    const { net } = oneBridge(), xs = along(1200), before = xs.map((x) => deckAt(net, x));
    const [ramp] = net.addRoad(straight({ x: 600, y: 400 }, { x: 600, y: 0 }), 'ramp', 0);
    const s = net.segs.get(ramp)!, joint = net.nodes.get(s.b)!;
    expect(net.segsAt(joint.id).length).toBe(3); // (it joined: the bridge was cut there)
    xs.forEach((x, i) => expect(deckAt(net, x)).toBeCloseTo(before[i], 1));
    expect(net.levelAt(s, 1) * LEVEL_H).toBeCloseTo(16, 3);
    expect(net.levelAt(s, 0)).toBe(0);
    // (and climbs all the way, without a step)
    const up = Array.from({ length: 21 }, (_, k) => net.levelAt(s, k / 20));
    for (let k = 1; k < up.length; k++) expect(up[k]).toBeGreaterThanOrEqual(up[k - 1] - 1e-6);
  });

  it('joins a ramp on a highway bridge the way an interchange does', () => {
    const { net } = oneBridge(1600, 'suspension', 'highway'), xs = along(1600), before = xs.map((x) => deckAt(net, x));
    for (const x of [500, 620, 980, 1100]) {
      const n = rampEndNode(net, { x, y: 0 }, { x: 1, y: 0 }, 16 / LEVEL_H)!;
      expect(n, `a ramp's end at ${x}`).not.toBeNull();
      net.addRoad(straight({ x, y: 0 }, { x: x + 200, y: 200 }), 'ramp', n.level, undefined, { startNode: n, freeEnd: true, levelEnd: 0 });
    }
    xs.forEach((x, i) => expect(deckAt(net, x)).toBeCloseTo(before[i], 1));
    expect(turns(xs.map((x) => deckAt(net, x)))).toBe(1);
    for (const s of net.segs.values()) if (s.type === 'ramp') expect(net.levelAt(s, 0) * LEVEL_H).toBeCloseTo(16, 3);
  });

  it('runs flat through pieces built one after another, whatever bridge each was given', () => {
    const net = new RoadNetwork(), styles: BridgeStyle[] = ['beam', 'suspension', 'cablestay', 'truss'];
    styles.forEach((style, k) => {
      const [id] = net.addRoad(straight({ x: k * 300, y: 0 }, { x: (k + 1) * 300, y: 0 }), 'avenue', 0);
      net.setBridge(id, style);
    });
    const hs = along(1200).map((x) => deckAt(net, x));
    expect(turns(hs)).toBe(1);
    expect(Math.max(...hs)).toBeCloseTo(16, 5); // (the tallest of them)
    for (const x of [200, 300, 600, 900, 1000]) expect(deckAt(net, x)).toBeCloseTo(16, 5);
  });

  it('takes the straight way on where another bridge branches off the deck', () => {
    const { net } = oneBridge(), xs = along(1200), before = xs.map((x) => deckAt(net, x));
    const [branch] = net.addRoad(straight({ x: 600, y: 30 }, { x: 600, y: 0 }), 'avenue', 0); // (short: its own run would not get far up)
    net.setBridge(branch, 'beam');
    xs.forEach((x, i) => expect(deckAt(net, x)).toBeCloseTo(before[i], 1));
    expect(net.levelAt(net.segs.get(branch)!, 1) * LEVEL_H).toBeCloseTo(16, 3);
    expect(net.levelAt(net.segs.get(branch)!, 0)).toBeCloseTo(0, 5);
  });

  it('does not count a road doubling back on itself as carrying on', () => {
    const net = new RoadNetwork();
    const [a] = net.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'highway', 0);
    const [b] = net.addRoad(straight({ x: 600, y: 0 }, { x: 0, y: 40 }), 'highway', 0);
    net.setBridge(a, 'beam');
    net.setBridge(b, 'beam');
    expect(net.levelAt(net.segs.get(a)!, 1)).toBeCloseTo(0, 5);
    expect(net.levelAt(net.segs.get(b)!, 0)).toBeCloseTo(0, 5);
  });

  it('carries a deck round a square corner over the water', () => {
    const net = new RoadNetwork();
    const [a] = net.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'avenue', 0);
    const [b] = net.addRoad(straight({ x: 300, y: 0 }, { x: 300, y: 300 }), 'avenue', 0);
    net.setBridge(a, 'truss');
    net.setBridge(b, 'truss');
    expect(net.levelAt(net.segs.get(a)!, 1) * LEVEL_H).toBeCloseTo(8, 5);
    expect(net.levelAt(net.segs.get(b)!, 0) * LEVEL_H).toBeCloseTo(8, 5);
  });

  it('draws the deck at the height the network says it is', () => {
    const { net } = oneBridge();
    net.addRoad(straight({ x: 600, y: 400 }, { x: 600, y: 0 }), 'ramp', 0);
    const hit = net.nearestSeg({ x: 80, y: 0 }, 0, (s) => !!s.bridge)!;
    net.splitSeg(hit.seg.id, hit.t);
    const idx = indexNet(net.snapshot());
    for (const s of net.segs.values()) {
      const sh = segShape(idx, s);
      for (const t of [0, 0.03, 0.2, 0.5, 0.8, 1]) expect(sh.heightAt(t), `${s.type} ${s.id} at ${t}`).toBeCloseTo(net.levelAt(s, t) * LEVEL_H, 1);
    }
  });

  it('tells the drawing when the deck over a piece has changed', () => {
    const { net, id } = oneBridge(), s = net.segs.get(id)!;
    const sig = () => segShape(indexNet(net.snapshot()), net.segs.get(s.id)!).sig;
    const [other] = net.addRoad(straight({ x: 1200, y: 0 }, { x: 1500, y: 0 }), 'avenue', 0);
    const was = sig();
    net.setBridge(other, 'suspension');
    expect(sig()).not.toBe(was);
  });
});

describe('ramps built onto a highway bridge', () => {
  /** A highway of pieces along y = o.y, the middle of it a bridge, with an avenue across it at the middle. */
  function highwayBridge() {
    const w = new World(), o = drySite(), L = 2400;
    for (let s = -L / 2; s < L / 2 - 1; s += 120) w.addStacked(straight({ x: o.x + s, y: o.y }, { x: o.x + s + 120, y: o.y }), 'highway', 1, 1);
    for (const s of w.net.segs.values()) if (s.type === 'highway') w.net.setBridge(s.id, 'suspension');
    w.addRoad(straight({ x: o.x, y: o.y - 700 }, { x: o.x, y: o.y + 700 }), 'avenue', 0);
    return { w, X: { x: o.x, y: o.y }, L };
  }
  /** The heights along each carriageway, by where along the highway. */
  function carriageways(w: World, X: { x: number; y: number }, L: number): number[][] {
    const net = w.net, out: number[][] = [];
    for (const way of [1, -1]) {
      const hs: number[] = [];
      for (let d = -L / 2 + 5; d < L / 2; d += 10) {
        let best: { s: RSeg; t: number; d: number } | null = null;
        for (const s of net.segsIn(X.x + d - 40, X.y - 40, X.x + d + 40, X.y + 40)) {
          if (s.type !== 'highway') continue;
          const c = net.cubic(s);
          if (Math.sign(c.p3.x - c.p0.x) !== way) continue;
          const h = closest(c, { x: X.x + d, y: X.y + (way > 0 ? -1 : 1) * 5 });
          if (!best || h.d < best.d) best = { s, t: h.t, d: h.d };
        }
        if (best) hs.push(net.levelAt(best.s, best.t) * LEVEL_H);
      }
      out.push(hs);
    }
    return out;
  }

  it('leaves the deck as it was: ramps come up to it', () => {
    const { w, X, L } = highwayBridge(), before = carriageways(w, X, L);
    expect(turns(before[0])).toBeLessThanOrEqual(1);
    const c = planConnection(w.net, [{ x: X.x - 60, y: X.y }, { x: X.x, y: X.y + 300 }]);
    if (typeof c === 'string') throw new Error(c);
    expect(typeof w.buildInterchange(c.plan, false)).toBe('number');
    const after = carriageways(w, X, L);
    after.forEach((hs, k) => { expect(hs.length).toBe(before[k].length); hs.forEach((h, i) => expect(h).toBeCloseTo(before[k][i], 0)); expect(turns(hs)).toBeLessThanOrEqual(1); });
    // Each ramp end on the highway is at the deck's height there.
    const net = w.net;
    let met = 0;
    for (const s of net.segs.values()) {
      if (s.type !== 'ramp') continue;
      for (const [n, t] of [[s.a, 0], [s.b, 1]] as const) {
        const hw = net.segsAt(n).find((o) => o.type === 'highway');
        if (!hw) continue;
        met++;
        expect(net.levelAt(s, t)).toBeCloseTo(net.levelAt(hw, hw.a === n ? 0 : 1), 3);
      }
    }
    expect(met).toBeGreaterThan(0);
  });
});

describe('a bridge over the water of a real map', () => {
  it('stays one smooth deck when a road is joined to it', () => {
    const w = new World();
    // (the default map has water across this line: see stackedRoads.test.ts)
    w.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0);
    const net = w.net, bridges = [...net.segs.values()].filter((s) => s.bridge);
    expect(bridges.length).toBeGreaterThan(0);
    const c = net.cubic(bridges[0]), x0 = Math.min(c.p0.x, c.p3.x), x1 = Math.max(c.p0.x, c.p3.x), xs = along(x1 - x0).map((d) => x0 + d);
    const before = xs.map((x) => deckAt(net, x));
    expect(Math.max(...before)).toBeGreaterThan(5);
    const mid = (x0 + x1) / 2;
    w.addRoad(straight({ x: mid, y: 90 }, { x: mid, y: 0 }), 'avenue', 0);
    xs.forEach((x, i) => expect(deckAt(net, x)).toBeCloseTo(before[i], 1));
    expect(turns(xs.map((x) => deckAt(net, x)))).toBeLessThanOrEqual(1);
  });
});
