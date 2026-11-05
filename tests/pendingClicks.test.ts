import { beforeEach, describe, expect, it } from 'vitest';
import { isClick, PendingClicks, segState, WAIT_MS } from '../src/input/pendingClicks';
import type { RSeg } from '../src/net/network';

describe('clicks waiting to show on the map', () => {
  let segs: Map<number, RSeg>, buildings: Set<number>, now: number, clicks: PendingClicks;
  const road = (a: number, b: number, zones?: object) => ({ id: 3, a, b, zones }) as unknown as RSeg;
  beforeEach(() => {
    segs = new Map([[3, road(1, 2)]]);
    buildings = new Set([7]);
    now = 1000;
    clicks = new PendingClicks((id) => segs.get(id), (id) => buildings.has(id), () => now);
  });
  const roadClick = () => clicks.add({ kind: 'road', seg: 3, span: [0.2, 0.6], was: segState(segs.get(3)!) });
  const zoneClick = () => clicks.add({ kind: 'zone', key: 'k', seg: 3, was: segState(segs.get(3)!) });

  it('a second click on the same stretch waits; the next stretch or another road does not', () => {
    roadClick();
    expect(clicks.roadGoing(3, 0.4)).toBe(true);
    expect(clicks.roadGoing(3, 0.8)).toBe(false);
    expect(clicks.roadGoing(4, 0.4)).toBe(false);
  });

  it('a road lets go once it has gone from the map', () => {
    roadClick();
    segs.delete(3);
    expect(clicks.roadGoing(3, 0.4)).toBe(false);
  });

  it('a road lets go once it has been cut, so that the stretch left can be clicked', () => {
    roadClick();
    segs.set(3, road(1, 9));
    expect(clicks.roadGoing(3, 0.4)).toBe(false);
  });

  it('a building waits until it has gone from the map', () => {
    clicks.add({ kind: 'building', id: 7 });
    expect(clicks.buildingGoing(7)).toBe(true);
    expect(clicks.buildingGoing(8)).toBe(false);
    buildings.delete(7);
    expect(clicks.buildingGoing(7)).toBe(false);
  });

  it('a building undone after it went can be bulldozed again at once', () => {
    clicks.add({ kind: 'building', id: 7 });
    buildings.delete(7);
    clicks.prune();
    buildings.add(7);
    expect(clicks.buildingGoing(7)).toBe(false);
  });

  it('zoning waits until the road shows it', () => {
    zoneClick();
    expect(clicks.zoning('k')).toBe(true);
    expect(clicks.zoning('other')).toBe(false);
    segs.set(3, road(1, 2, { r: 'res-low' }));
    expect(clicks.zoning('k')).toBe(false);
  });

  it('a refusal lets everything be asked again', () => {
    roadClick(); zoneClick(); clicks.add({ kind: 'building', id: 7 });
    clicks.clear();
    expect(clicks.roadGoing(3, 0.4)).toBe(false);
    expect(clicks.zoning('k')).toBe(false);
    expect(clicks.buildingGoing(7)).toBe(false);
  });

  it('nothing waits past the time limit, even if the map never changes', () => {
    roadClick(); zoneClick(); clicks.add({ kind: 'building', id: 7 });
    now += WAIT_MS;
    expect(clicks.buildingGoing(7)).toBe(true);
    now += 1;
    expect(clicks.roadGoing(3, 0.4)).toBe(false);
    expect(clicks.zoning('k')).toBe(false);
    expect(clicks.buildingGoing(7)).toBe(false);
  });
});

describe('the bulldozer: click or box', () => {
  it('a hand that wandered a little still clicked', () => {
    expect(isClick(0, 0, false)).toBe(true);
    expect(isClick(8, 7, false)).toBe(true);
    expect(isClick(20, 0, false)).toBe(false);
  });
  it('Shift, or the Area switch, wants a box however small', () => {
    expect(isClick(8, 7, true)).toBe(false);
  });
});
