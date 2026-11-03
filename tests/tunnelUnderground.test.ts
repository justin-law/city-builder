import { describe, expect, it } from 'vitest';
import { LEVEL_H } from '../src/config';
import { straight, type V2 } from '../src/net/geometry';
import type { RSeg } from '../src/net/network';
import { applyCommand, type Command } from '../src/online/commands';
import { pickUpLevel, roadLevelAt, undergroundViewOn } from '../src/input/roadHeight';
import { snapToRoad } from '../src/input/squareUp';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** What the server does with a command from a player (see sharedHeight.test.ts). */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const street = (x0: number, y0: number, x1: number, y1: number, level = 0): Command =>
  ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type: 'street', level, bridge: 'auto' });
/** A highway as the shared world's road tool sends it, with Ramps on (Tools.clickOnline). */
const highway = (x0: number, y0: number, x1: number, y1: number, level = 0): Command =>
  ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type: 'highway', level, bridge: 'auto', ramps: 'ramps' });

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest-');
  return w;
}

/** How far above the ground (metres) the road's surface is at the end of s nearest p. */
function heightAt(w: World, s: RSeg, p: V2): number {
  const a = w.net.nodes.get(s.a)!, b = w.net.nodes.get(s.b)!;
  return w.net.levelAt(s, Math.hypot(a.x - p.x, a.y - p.y) < Math.hypot(b.x - p.x, b.y - p.y) ? 0 : 1) * LEVEL_H;
}
/** The road pieces with an end within r of p. */
function endingAt(w: World, p: V2, r = 45): RSeg[] {
  return [...w.net.segs.values()].filter((s) => [s.a, s.b].some((id) => { const n = w.net.nodes.get(id)!; return Math.hypot(n.x - p.x, n.y - p.y) < r; }));
}

describe('a tunnel stays underground until the height is raised', () => {
  it('extends a ground street down: the end clicked is underground, and each one after it', () => {
    const w = sharedWorld(), Y = 900;
    expect(run(w, 'ann', street(-3800, Y, -3650, Y)).ok).toBe(true);
    expect(run(w, 'ann', street(-3650, Y, -3400, Y, -1)).ok).toBe(true);
    const first = endingAt(w, { x: -3400, y: Y }, 5);
    expect(first.length).toBe(1);
    expect(first[0].tunnel).toBe(true);
    expect(heightAt(w, first[0], { x: -3400, y: Y })).toBeCloseTo(-9);
    // Its portal is where it left the road.
    expect(heightAt(w, first[0], { x: -3650, y: Y })).toBeCloseTo(0);
    // Keep drawing: still down at the joint, and at the new end.
    expect(run(w, 'ann', street(-3400, Y, -3150, Y, -1)).ok).toBe(true);
    const at = endingAt(w, { x: -3400, y: Y }, 5);
    expect(at.length).toBe(2);
    for (const s of at) expect(heightAt(w, s, { x: -3400, y: Y })).toBeCloseTo(-9);
    const last = endingAt(w, { x: -3150, y: Y }, 5);
    expect(heightAt(w, last[0], { x: -3150, y: Y })).toBeCloseTo(-9);
    // Back to Ground: the tunnel comes up at that point, and the new road runs on from it.
    expect(run(w, 'ann', street(-3150, Y, -3000, Y, 0)).ok).toBe(true);
    const up = endingAt(w, { x: -3150, y: Y }, 5);
    expect(up.length).toBe(2);
    for (const s of up) expect(heightAt(w, s, { x: -3150, y: Y })).toBeCloseTo(0);
    expect(up.some((s) => !s.tunnel)).toBe(true);
    // The joint before stays out of sight.
    for (const s of endingAt(w, { x: -3400, y: Y }, 5)) expect(heightAt(w, s, { x: -3400, y: Y })).toBeCloseTo(-9);
  });

  it('does the same for a two-way highway, with Ramps on', () => {
    const w = sharedWorld(), Y = 900;
    const a = run(w, 'ann', highway(-3800, Y, -3500, Y));
    expect(a.ok, a.text).toBe(true);
    const down = run(w, 'ann', highway(-3500, Y, -3200, Y, -1));
    expect(down.ok, down.text).toBe(true);
    // Both carriageways are down at the end clicked.
    const end1 = endingAt(w, { x: -3200, y: Y });
    expect(end1.length).toBe(2);
    for (const s of end1) { expect(s.tunnel).toBe(true); expect(heightAt(w, s, { x: -3200, y: Y })).toBeCloseTo(-9); }
    // Both come up where they leave the ground highway.
    const portal = endingAt(w, { x: -3500, y: Y }).filter((s) => s.tunnel);
    expect(portal.length).toBe(2);
    for (const s of portal) expect(heightAt(w, s, { x: -3500, y: Y })).toBeCloseTo(0);
    // A second click carries on from the first, joined, and out of sight.
    const on = run(w, 'ann', highway(-3200, Y, -2900, Y, -1));
    expect(on.ok, on.text).toBe(true);
    const joint = endingAt(w, { x: -3200, y: Y });
    expect(joint.length).toBe(4);
    for (const s of joint) expect(heightAt(w, s, { x: -3200, y: Y })).toBeCloseTo(-9);
    expect(w.highwayEnd({ x: -2900, y: Y })).not.toBeNull();
    // Raised back to Ground: both carriageways come up, and carry on as highway.
    const up = run(w, 'ann', highway(-2900, Y, -2700, Y, 0));
    expect(up.ok, up.text).toBe(true);
    const out = endingAt(w, { x: -2900, y: Y });
    expect(out.length).toBe(4);
    for (const s of out) expect(heightAt(w, s, { x: -2900, y: Y })).toBeCloseTo(0);
    expect(out.filter((s) => !s.tunnel).length).toBe(2);
  });

  it('passes under a road it ends beneath, rather than coming up to join it', () => {
    const w = sharedWorld(), X = -3200;
    run(w, 'bob', street(X, 700, X, 1100));
    const before = w.net.segs.size;
    expect(run(w, 'ann', street(-3500, 900, X, 900, -1)).ok).toBe(true);
    // (Bob's street is not cut in two, and the tunnel's end is out of sight under it)
    expect(w.net.segs.size).toBe(before + 1);
    const t = [...w.net.segs.values()].find((s) => s.tunnel)!;
    expect(heightAt(w, t, { x: X, y: 900 })).toBeCloseTo(-9);
    const bob = w.net.nearestSeg({ x: X, y: 800 }, 2, (s) => s.owner === 'bob')!.seg;
    expect(w.net.cubic(bob).p0.y).toBeCloseTo(700);
    expect(w.net.cubic(bob).p3.y).toBeCloseTo(1100);
  });

  it('ignores a road or a highway it passes under, with Ramps on: no ramps underground', () => {
    const w = sharedWorld(), Y = 900;
    run(w, 'bob', street(-3200, 700, -3200, 1100));
    const ramps = () => [...w.net.segs.values()].filter((s) => s.type === 'ramp').length, before = ramps();
    const r = run(w, 'ann', highway(-3350, Y, -2950, Y, -1));
    expect(r.ok, r.text).toBe(true);
    expect(ramps()).toBe(before);
  });

  it('digs under a building: only the end that comes up needs the land', () => {
    const w = sharedWorld(), Y = 900;
    // Bob's street and a hand-placed building on it, right where the tunnel ends.
    run(w, 'bob', street(-3300, Y + 200, -3100, Y + 200));
    expect(run(w, 'bob', { t: 'place', kind: 'park', p: { x: -3200, y: Y + 170 } }).ok).toBe(true);
    const park = [...w.buildings.values()].find((b) => b.owner === 'bob' && b.kind === 'park')!;
    const under = { x: park.ox + (park.vx * park.d) / 2, y: park.oy + (park.vy * park.d) / 2 };
    const r = run(w, 'ann', { t: 'road', c: straight({ x: under.x - 300, y: under.y }, under), type: 'street', level: -1, bridge: 'auto' });
    expect(r.ok, r.text).toBe(true);
    expect(w.buildings.has(park.id)).toBe(true);
    // Coming up there would cut through it: refused, it isn't Ann's.
    const up = run(w, 'ann', { t: 'road', c: straight(under, { x: under.x + 300, y: under.y }), type: 'street', level: 0, bridge: 'auto' });
    expect(up.ok).toBe(false);
    expect(up.text).toMatch(/building someone else made/);
  });

  it('lets a ground road cross a tunnel, or end on top of one, without joining it', () => {
    const w = sharedWorld();
    run(w, 'ann', street(-3600, 900, -3300, 900, -1));
    run(w, 'ann', street(-3300, 900, -3000, 900, -1));
    const tunnels = () => [...w.net.segs.values()].filter((s) => s.tunnel).length;
    expect(tunnels()).toBe(2);
    // Across its middle, and ending right over it, and ending right over the joint between its pieces.
    expect(run(w, 'bob', street(-3450, 700, -3450, 1100)).ok).toBe(true);
    expect(run(w, 'bob', street(-3150, 700, -3150, 900)).ok).toBe(true);
    expect(run(w, 'bob', street(-3300, 1100, -3300, 900)).ok).toBe(true);
    expect(tunnels()).toBe(2);
    for (const s of endingAt(w, { x: -3300, y: 900 }, 3).filter((x) => x.tunnel)) expect(heightAt(w, s, { x: -3300, y: 900 })).toBeCloseTo(-9);
  });
});

describe('the height in hand', () => {
  it('stays as chosen across the end click and each segment after it, snapping or not', () => {
    const w = sharedWorld(), Y = 900;
    run(w, 'ann', street(-3800, Y, -3650, Y));
    // The tool is on the ground; a tap on the road picks up its height, the same.
    expect(pickUpLevel(roadLevelAt(w, { x: -3650, y: Y }, false, 0), 0, false)).toBeNull();
    // Lowered by hand, then a new road started on the ground road: the tunnel stands, chosen or not.
    expect(pickUpLevel(roadLevelAt(w, { x: -3650, y: Y }, false, -1), -1, true)).toBeNull();
    expect(pickUpLevel(roadLevelAt(w, { x: -3650, y: Y }, false, -1), -1, false)).toBeNull();
    // A road's end snaps to tunnels only while tunnelling: a ground node beside the end does not take it.
    expect(snapToRoad(w.net, { x: -3645, y: Y + 3 }, 'under')).toEqual({ x: -3645, y: Y + 3 });
    run(w, 'ann', street(-3650, Y, -3400, Y, -1));
    expect(snapToRoad(w.net, { x: -3395, y: Y + 3 }, 'under')).toEqual({ x: -3400, y: Y });
    run(w, 'ann', street(-3400, Y, -3150, Y, -1));
    // An inner joint of the tunnel is no place for a road on the ground to join: nothing to snap to there.
    expect(snapToRoad(w.net, { x: -3395, y: Y + 8 }, 'surface')).toEqual({ x: -3395, y: Y + 8 });
    // The tunnel's open end is where a road on the ground comes up from.
    expect(snapToRoad(w.net, { x: -3145, y: Y + 3 }, 'surface')).toEqual({ x: -3150, y: Y });
  });

  it('picks up a road\'s height only for a fresh start, not over one chosen by hand', () => {
    expect(pickUpLevel(1, 0, false)).toBe(1); // (a fresh road on an overpass)
    expect(pickUpLevel(-1, 0, false)).toBe(-1); // (on a tunnel)
    expect(pickUpLevel(0, 1, false)).toBe(0); // (raised, on a road on the ground)
    expect(pickUpLevel(0, -1, false)).toBeNull(); // (a tunnel is drawn on purpose)
    expect(pickUpLevel(null, 1, false)).toBeNull(); // (no road there)
    expect(pickUpLevel(1, 1, false)).toBeNull(); // (the same)
    expect(pickUpLevel(-1, 0, true)).toBeNull(); // (ground chosen by hand, on a tunnel's end: it comes up there)
    expect(pickUpLevel(1, -1, true)).toBeNull();
  });

  it('carries on underground from the end of a tunnel, ground road or highway alike', () => {
    const w = sharedWorld(), Y = 900;
    run(w, 'ann', street(-3800, Y, -3500, Y, -1));
    expect(roadLevelAt(w, { x: -3500, y: Y }, false, 0)).toBe(-1);
    run(w, 'ann', highway(-3800, Y + 500, -3500, Y + 500, -1));
    expect(roadLevelAt(w, { x: -3500, y: Y + 500 }, true, 0)).toBe(-1);
  });

  it('prefers the road on top where a ground road runs over a tunnel', () => {
    const w = sharedWorld();
    run(w, 'ann', street(-3600, 900, -3300, 900, -1));
    run(w, 'bob', street(-3450, 700, -3450, 1100));
    expect(roadLevelAt(w, { x: -3450, y: 800 }, false, 0)).toBe(0);
    expect(roadLevelAt(w, { x: -3450, y: 900 }, false, 0)).toBe(0);
    expect(roadLevelAt(w, { x: -3550, y: 900 }, false, 0)).toBe(-1);
  });
});

describe('the underground view', () => {
  it('is on while a road tool is drawing below ground, and off otherwise', () => {
    expect(undergroundViewOn('road', -1)).toBe(true);
    expect(undergroundViewOn('road', 0)).toBe(false);
    expect(undergroundViewOn('road', 1)).toBe(false);
    expect(undergroundViewOn('inspect', -1)).toBe(false);
    expect(undergroundViewOn('zone', -1)).toBe(false);
  });
});
