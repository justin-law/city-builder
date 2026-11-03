import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { joinsRoads } from '../src/net/tieEnds';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

describe('near misses become T junctions', () => {
  const o = drySite();
  const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  /** The node at p (within a metre) and how many roads meet there. */
  const meeting = (w: World, p: V2) => {
    const n = w.net.nearestNode(p, 1);
    return n ? w.net.segsAt(n.id).length : 0;
  };
  const deadEnds = (w: World) => [...w.net.nodes.values()].filter((n) => w.net.segsAt(n.id).length === 1).length;
  /** An east-west avenue through P(0, 0), and a north-south one coming down to P(0, endY). */
  const pair = (endY: number, eastWestFirst: boolean) => {
    const w = new World();
    const ew = () => w.addRoad(straight(P(-200, 0), P(200, 0)), 'avenue', 0);
    const ns = () => w.addRoad(straight(P(0, -300), P(0, endY)), 'avenue', 0);
    if (eastWestFirst) { ew(); ns(); } else { ns(); ew(); }
    return w;
  };

  it('joins a road crossing just short of another road\'s end', () => {
    const w = pair(-14, false);
    expect(meeting(w, P(0, 0))).toBe(3);
    expect(deadEnds(w)).toBe(3);
  });

  it('cuts off the stub when a road crosses just before another road\'s end', () => {
    const w = pair(7, false);
    expect(meeting(w, P(0, 0))).toBe(3);
    expect(deadEnds(w)).toBe(3);
  });

  it('joins a new road that stops just short of another', () => {
    const w = pair(-14, true);
    expect(meeting(w, P(0, 0))).toBe(3);
    expect(deadEnds(w)).toBe(3);
  });

  it('cuts off a new road that runs just past another', () => {
    const w = pair(7, true);
    expect(meeting(w, P(0, 0))).toBe(3);
    expect(deadEnds(w)).toBe(3);
  });

  it('keeps a crossroads whose far arm is long, and a short road drawn right across another', () => {
    expect(meeting(pair(60, true), P(0, 0))).toBe(4);
    const w = new World();
    w.addRoad(straight(P(-200, 0), P(200, 0)), 'avenue', 0);
    w.addRoad(straight(P(0, -16), P(0, 16)), 'street', 0);
    expect(meeting(w, P(0, 0))).toBe(4);
  });

  it('leaves alone a road that only ends beside another, running alongside it', () => {
    const w = new World();
    w.addRoad(straight(P(-200, 0), P(200, 0)), 'avenue', 0);
    w.addRoad(straight(P(-300, -16), P(0, -16)), 'avenue', 0);
    expect(deadEnds(w)).toBe(4);
  });

  it('lets a link shorter than the shortest road close a gap between two roads', () => {
    // (two avenues side by side, left alone above: a link kerb to kerb is a few metres long)
    const w = new World();
    w.addRoad(straight(P(-200, 0), P(200, 0)), 'avenue', 0);
    w.addRoad(straight(P(-300, -16), P(0, -16)), 'avenue', 0);
    const hw = w.net.halfWidth([...w.net.segs.values()][0]);
    const link = straight(P(-100, -hw + 0.5), P(-100, -16 + hw - 0.5));
    expect(joinsRoads(w.net, link)).toBe(true);
    expect(joinsRoads(w.net, straight(P(-100, -hw + 0.5), P(-100, -60)))).toBe(false);
    w.addRoad(link, 'avenue', 0);
    expect(meeting(w, P(-100, 0))).toBe(3);
    expect(meeting(w, P(-100, -16))).toBe(3);
  });
});
