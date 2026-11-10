import { beforeEach, describe, expect, it } from 'vitest';
import { PendingClicks, segState, WAIT_MS } from '../src/input/pendingClicks';
import { straight } from '../src/net/geometry';
import { RoadNetwork, type RSeg } from '../src/net/network';
import { indexSnapshot, netDelta } from '../src/online/interest';
import { buildZoneGeometry, buildZonePreview, zoneParts } from '../src/render/roadMesh';
import { World } from '../src/world/world';
import { setZone, ZONES } from '../src/world/zoning';

const COLORS = Object.fromEntries(Object.entries(ZONES).map(([k, z]) => [k, z.color]));

/** Streets in two chunks well apart (chunks are 512 m), as a server has them. */
function town(): World {
  const w = new World();
  w.addRoad(straight({ x: 50, y: 100 }, { x: 250, y: 100 }), 'street', 0);
  w.addRoad(straight({ x: 50, y: 300 }, { x: 250, y: 300 }), 'street', 0);
  w.addRoad(straight({ x: 1600, y: 100 }, { x: 1800, y: 100 }), 'street', 0);
  return w;
}
const segNear = (net: RoadNetwork, x: number, y: number) => net.nearestSeg({ x, y }, 30)!.seg;

/** The browser's copy of the server's roads, and how to send it the server's next change. */
function browserOf(w: World) {
  const held = RoadNetwork.fromSnapshot(w.net.snapshot());
  held.version = 1;
  let idx = indexSnapshot(w.net.snapshot());
  return {
    held,
    pass(edit: () => void) {
      edit();
      const now = w.net.snapshot(), next = indexSnapshot(now);
      held.applyEdits([netDelta(idx, now, next)], held.version + 1);
      idx = next;
    },
  };
}

const vertices = (parts: ReturnType<typeof zoneParts>) => [...parts.values()].reduce((n, p) => n + p.build().reduce((m, g) => m + g.attributes.position.count, 0), 0);

describe('zoning online shows at once', () => {
  it('a zone change from the server is zoning only: it reaches its own road and nothing else', () => {
    const w = town(), b = browserOf(w), at = b.held.version;
    const s = segNear(w.net, 150, 100);
    b.pass(() => setZone(s, 1, 'res-low'));
    expect(b.held.zonesOnlySince(at)).toBe(true);
    expect([...b.held.changedSince(at)!]).toEqual([s.id]);
    expect(b.held.segs.get(s.id)!.zones).toEqual({ r: 'res-low' });
  });

  it('a road built is not zoning only, nor is anything since that takes it in', () => {
    const w = town(), b = browserOf(w), at = b.held.version;
    b.pass(() => setZone(segNear(w.net, 150, 100), 1, 'res-low'));
    const zoned = b.held.version;
    b.pass(() => { w.addRoad(straight({ x: 150, y: 100 }, { x: 150, y: 300 }), 'street', 0); });
    expect(b.held.zonesOnlySince(zoned)).toBe(false);
    expect(b.held.zonesOnlySince(at)).toBe(false);
    expect(b.held.zonesOnlySince(b.held.version)).toBe(false); // (nothing since: nothing to skip)
  });

  it('the overlay by chunk rebuilds only the chunk zoned, and draws what the one merged mesh drew', () => {
    const w = town(), b = browserOf(w);
    b.pass(() => { setZone(segNear(w.net, 150, 100), 1, 'res-low'); setZone(segNear(w.net, 1700, 100), -1, 'com-low'); });
    const first = zoneParts(b.held, COLORS);
    expect(first.size).toBe(2);
    expect(vertices(first)).toBe(buildZoneGeometry(b.held.snapshot(), COLORS).attributes.position.count);
    b.pass(() => setZone(segNear(w.net, 150, 300), 0, 'office'));
    const next = zoneParts(b.held, COLORS);
    const far = [...first.keys()].find((k) => k !== [...first.keys()][0])!;
    const near = [...next.keys()].find((k) => next.get(k)!.sig !== first.get(k)?.sig);
    expect(next.get(far)!.sig).toBe(first.get(far)!.sig); // (the chunk far away is left as it is)
    expect(near).toBeDefined();
    expect(vertices(next)).toBe(buildZoneGeometry(b.held.snapshot(), COLORS).attributes.position.count);
  });

  it('zoning painted here, which changes no version, still shows', () => {
    const w = town();
    const before = zoneParts(w.net, COLORS);
    setZone(segNear(w.net, 150, 100), 1, 'res-low');
    const after = zoneParts(w.net, COLORS);
    expect(before.size).toBe(0);
    expect(after.size).toBe(1);
    setZone(segNear(w.net, 150, 100), 1, null);
    expect(zoneParts(w.net, COLORS).size).toBe(0);
  });

  it('the stretch painted is drawn from the road alone, both sides or one; a road gone draws nothing', () => {
    const w = town(), s = segNear(w.net, 150, 100);
    const one = buildZonePreview(w.net, [{ seg: s.id, span: [0, 1], side: 1, zone: 'res-low' }], COLORS, '#eeeeee').attributes.position.count;
    const both = buildZonePreview(w.net, [{ seg: s.id, span: [0, 1], side: 0, zone: null }], COLORS, '#eeeeee').attributes.position.count;
    expect(one).toBeGreaterThan(0);
    expect(both).toBe(one * 2);
    expect(buildZonePreview(w.net, [{ seg: 999999, span: [0, 1], side: 1, zone: 'res-low' }], COLORS, '#eeeeee').attributes.position.count ?? 0).toBe(0);
  });
});

describe('zoning painted and waiting for the server', () => {
  let segs: Map<number, RSeg>, now: number, clicks: PendingClicks;
  const road = (zones?: object) => ({ id: 3, a: 1, b: 2, zones }) as unknown as RSeg;
  const paint = { seg: 3, span: [0, 1] as [number, number], side: 1 as const, zone: 'res-low' };
  beforeEach(() => {
    segs = new Map([[3, road()]]);
    now = 1000;
    clicks = new PendingClicks((id) => segs.get(id), () => false, () => now);
    clicks.add({ kind: 'zone', key: 'k', seg: 3, was: segState(segs.get(3)!), paint });
  });

  it('is drawn from the click on', () => {
    expect(clicks.painted()).toEqual([paint]);
    expect(clicks.version).toBe(1);
  });

  it('goes once the map has the server\'s zoning (in the same check that lets the click go)', () => {
    segs.set(3, road({ r: 'res-low' }));
    expect(clicks.painted()).toEqual([]);
    expect(clicks.zoning('k')).toBe(false);
    expect(clicks.version).toBe(2);
  });

  it('goes when the server refuses, or after the wait', () => {
    clicks.clear();
    expect(clicks.painted()).toEqual([]);
    expect(clicks.version).toBe(2);
    clicks.add({ kind: 'zone', key: 'k', seg: 3, was: segState(segs.get(3)!), paint });
    now += WAIT_MS + 1;
    expect(clicks.painted()).toEqual([]);
  });

  it('a bulldozer click is nothing to draw, and leaves the version alone', () => {
    clicks.add({ kind: 'building', id: 7 });
    expect(clicks.painted()).toEqual([paint]);
    expect(clicks.version).toBe(1);
  });
});
