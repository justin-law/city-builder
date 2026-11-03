import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { alongRoad, dropAt, EYE_H, spotPose, towardsB, walk } from '../src/input/streetWalk';

const N = 0, E = Math.PI / 2, S = Math.PI;
const near = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 0.01;

/** A crossroads at the origin: a north-south street and an east-west one, each 200 m long. */
function crossroads(): RoadNetwork {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: 0, y: -100 }, { x: 0, y: 100 }), 'street', 0);
  net.addRoad(straight({ x: -100, y: 0 }, { x: 100, y: 0 }), 'street', 0);
  return net;
}

describe('Street View walking', () => {
  it('drops onto the nearest road, and only near one', () => {
    const net = crossroads();
    const at = dropAt(net, { x: 6, y: 50 })!;
    expect(at).not.toBeNull();
    const pose = spotPose(net, at)!;
    expect(pose.p.x).toBeCloseTo(0, 1);
    expect(pose.p.y).toBeCloseTo(50, 0);
    expect(pose.h).toBeCloseTo(EYE_H);
    expect(dropAt(net, { x: 70, y: 70 })).toBeNull();
  });

  it('faces along the road, the way nearer the map', () => {
    const net = crossroads(), at = dropAt(net, { x: 0, y: 50 })!;
    expect(near(alongRoad(net, at, 0.3), N)).toBe(true);
    expect(near(alongRoad(net, at, 2.9), S)).toBe(true);
  });

  it('walks along a road and straight on through a junction', () => {
    const net = crossroads(), at = dropAt(net, { x: 0, y: -50 })!;
    const r = walk(net, at, towardsB(net, at, N), 100, N);
    const p = spotPose(net, r.at)!.p;
    expect(p.x).toBeCloseTo(0, 1);
    expect(p.y).toBeCloseTo(50, 0);
    expect(r.turn).toBeCloseTo(0, 3);
    expect(r.stopped).toBe(false);
  });

  it('takes the side road the eye looks down, and turns with it', () => {
    const net = crossroads(), at = dropAt(net, { x: 0, y: -50 })!;
    const r = walk(net, at, towardsB(net, at, N), 80, E + 0.2); // (looking right as it comes to the junction)
    const p = spotPose(net, r.at)!.p;
    expect(p.x).toBeCloseTo(30, 0);
    expect(p.y).toBeCloseTo(0, 1);
    expect(r.turn).toBeCloseTo(E, 2);
  });

  it('walks backwards, and stops at a dead end', () => {
    const net = crossroads(), at = dropAt(net, { x: 0, y: 50 })!;
    const back = walk(net, at, towardsB(net, at, S), 30, S); // (facing north, walking backwards: the way south)
    expect(spotPose(net, back.at)!.p.y).toBeCloseTo(20, 0);
    const end = walk(net, at, towardsB(net, at, N), 500, N);
    expect(end.stopped).toBe(true);
    expect(spotPose(net, end.at)!.p.y).toBeCloseTo(100, 0);
  });
});
