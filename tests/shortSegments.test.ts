import { describe, expect, it } from 'vitest';
import { cubicLength, quadToCubic, straight, type V2 } from '../src/net/geometry';
import { MIN_SEG } from '../src/net/network';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

/**
 * Drawing roads near other roads must not leave pieces of road a few metres long between junctions (or out to a
 * dead end): they broke junction shapes, lane layouts and the snapping of the next road drawn there.
 */
describe('no short road pieces from drawing', () => {
  const o = drySite();
  const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  const segLen = (w: World, id: number) => cubicLength(w.net.cubic(w.net.segs.get(id)!));
  /** The shortest piece of ordinary road in the world (m). */
  const shortest = (w: World) => Math.min(...[...w.net.segs.values()].map((s) => segLen(w, s.id)));
  /** How many roads meet at the node at p (within a metre). */
  const meeting = (w: World, p: V2, r = 1) => { const n = w.net.nearestNode(p, r); return n ? w.net.segsAt(n.id).length : 0; };
  /** A crossroads of two streets at P(0, 0). */
  const crossroads = (type: 'street' | 'avenue' = 'street') => {
    const w = new World();
    w.addRoad(straight(P(-200, 0), P(200, 0)), type, 0);
    w.addRoad(straight(P(0, -200), P(0, 200)), type, 0);
    return w;
  };

  it('has one minimum, the same as the shortest road that can be built', async () => {
    const { MIN_ROAD } = await import('../src/online/commands');
    expect(MIN_SEG).toBe(MIN_ROAD);
  });

  it('crossing a road a few metres from a junction goes through the junction', () => {
    for (const off of [3, 5, 7]) {
      const w = new World();
      w.addRoad(straight(P(-200, 0), P(200, 0)), 'street', 0);
      w.addRoad(straight(P(-150, -150), P(0, 0)), 'street', 0); // (a T from the north-west)
      w.addRoad(straight(P(off, -120), P(off, 120)), 'street', 0);
      expect(shortest(w), `${off} m off`).toBeGreaterThanOrEqual(MIN_SEG);
      expect(meeting(w, P(0, 0)), `${off} m off`).toBe(5); // (T + the new road through it: a junction of five arms)
    }
  });

  it('ending on a road just beside a junction ends at the junction', () => {
    for (const off of [6.5, 7.5]) {
      const w = crossroads();
      w.addRoad(straight(P(off, 120), P(off, 0)), 'street', 0);
      expect(shortest(w), `${off} m off`).toBeGreaterThanOrEqual(MIN_SEG);
    }
  });

  it('starting on a road just short of its dead end starts at the dead end', () => {
    const w = new World();
    w.addRoad(straight(P(-200, 0), P(0, 0)), 'street', 0);
    w.addRoad(straight(P(-7, 0), P(-7, 120)), 'street', 0);
    expect(shortest(w)).toBeGreaterThanOrEqual(MIN_SEG);
  });

  it('a road drawn across a corner, close by a crossroads, makes no slivers', () => {
    for (const k of [4, 6, 9]) {
      const w = crossroads();
      w.addRoad(straight(P(-100, k + 100), P(k + 100, -100)), 'street', 0);
      expect(shortest(w), `${k} m`).toBeGreaterThanOrEqual(MIN_SEG);
    }
  });

  it('a road that starts or ends a few metres from a crossing starts or ends at it', () => {
    const w = new World();
    w.addRoad(straight(P(-200, 0), P(200, 0)), 'street', 0);
    w.addRoad(straight(P(40, -5), P(40, 150)), 'street', 0); // (starts 5 m short of the road: it reaches across)
    w.addRoad(straight(P(-40, 150), P(-40, -5)), 'street', 0); // (runs 5 m past it)
    w.addRoad(straight(P(100, 4), P(100, -150)), 'street', 0); // (starts on its far kerb)
    expect(shortest(w)).toBeGreaterThanOrEqual(MIN_SEG);
    for (const x of [40, -40, 100]) expect(meeting(w, P(x, 0), 2), `at ${x}`).toBe(3);
  });

  it('a curve crossing a straight road near its junction makes no slivers', () => {
    const w = crossroads();
    w.addRoad(quadToCubic(P(-120, -60), P(10, 5), P(120, -60)), 'street', 0);
    expect(shortest(w)).toBeGreaterThanOrEqual(MIN_SEG);
  });

  it('two roads a few metres apart, crossed, meet the new road at one junction', () => {
    const w = new World();
    w.addRoad(straight(P(-200, 0), P(200, 0)), 'street', 0);
    w.addRoad(straight(P(-200, 6), P(-30, 6)), 'street', 0); // (a road ending just alongside: a near miss)
    w.addRoad(straight(P(-60, -100), P(-60, 100)), 'street', 0);
    expect(shortest(w)).toBeGreaterThanOrEqual(MIN_SEG);
  });

  it('wide roads keep their junctions apart by more: half an avenue\'s width', () => {
    const w = crossroads('avenue');
    w.addRoad(straight(P(8.5, -120), P(8.5, 120)), 'avenue', 0);
    const hw = w.net.halfWidth([...w.net.segs.values()][0]);
    expect(shortest(w)).toBeGreaterThanOrEqual(Math.max(MIN_SEG, hw) - 0.01);
  });

  it('crossing a road a few metres before its dead end cuts the stub off and does not bend the new road', () => {
    const w = new World();
    w.addRoad(straight(P(0, -200), P(0, 5)), 'street', 0); // (stops 5 m past where the next road crosses)
    w.addRoad(straight(P(-150, 0), P(150, 0)), 'street', 0);
    expect(shortest(w)).toBeGreaterThanOrEqual(MIN_SEG);
    expect(meeting(w, P(0, 0))).toBe(3);
    // (a short road crossed in its middle stays whole: both its halves are stubs)
    const v = new World();
    v.addRoad(straight(P(0, -7), P(0, 7)), 'street', 0);
    v.addRoad(straight(P(-150, 0), P(150, 0)), 'street', 0);
    expect(meeting(v, P(0, 0))).toBeGreaterThanOrEqual(3);
  });

  it('a road drawn well clear of a junction still crosses where it was drawn', () => {
    const w = crossroads();
    w.addRoad(straight(P(30, -120), P(30, 120)), 'street', 0);
    expect(meeting(w, P(30, 0))).toBe(4);
    expect(meeting(w, P(0, 0))).toBe(4);
  });

  it('short pieces already there (an old save) are tidied away when a road is drawn by them', () => {
    const w = crossroads();
    // Made the way an older version did: a street cut 4 m east of the crossroads, and a road going north from the cut.
    const east = w.net.nearestSeg(P(50, 0), 1)!.seg;
    const cut = w.net.splitSeg(east.id, w.net.nearestSeg(P(4, 0), 1, (s) => s.id === east.id)!.t); // (no minimum: as it was)
    w.net.addRoad(straight(P(4, 0), P(60, 100)), 'street', 0, undefined, { startNode: cut });
    expect(shortest(w)).toBeLessThan(MIN_SEG);
    w.addRoad(straight(P(60, 100), P(60, 180)), 'street', 0); // (drawn on from there: touches the old sliver)
    expect(shortest(w)).toBeGreaterThanOrEqual(MIN_SEG);
    expect(meeting(w, P(0, 0))).toBe(5); // (the two junctions are one)
  });
});
