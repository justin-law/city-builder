import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/**
 * An avenue drawn over a built-up street, taken back: by the player's undo, or because a later piece of the same stroke
 * was refused (or another cell said no). The undo used to take away only the new pieces of road: the street stayed
 * an avenue, cut where the drag had cut it, and the buildings that made way for it stayed gone, because the avenue was
 * still in their way. A refused stroke did that without a word to anyone: the server's roads and buildings were no
 * longer what the players and the traffic had.
 */
describe('taking back an avenue drawn over a street', () => {
  function sharedWorld(): World {
    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    w.plots!.isGuest = (id) => id.startsWith('guest-');
    return w;
  }
  function run(w: World, who: string, cmd: Command) {
    w.plots!.as(who);
    w.plots!.actorGuest = w.plots!.isGuest(who);
    const r = applyCommand(w, cmd);
    if (r.ok) w.commit();
    return r;
  }
  const X = -4400, Y = 2300, pt = (x: number, y: number): V2 => ({ x: X + x, y: Y + y });
  const road = (type: 'street' | 'avenue', a: V2, b: V2, then: V2[] = []): Command => ({ t: 'road', c: straight(a, b), type, level: 0, bridge: 'auto', ...(then.length ? { then: then.map((p, k) => straight(k ? then[k - 1] : b, p)) } : {}) });
  /** Ann's street along y = 0 from 0 to 380, built up on both sides close to it (an avenue is wider: they're in its way). */
  function town(w: World): number[] {
    expect(run(w, 'ann', road('street', pt(0, 0), pt(380, 0))).ok).toBe(true);
    const ids: number[] = [];
    for (let x = 20; x < 380; x += 40) for (const y of [-9, 9]) {
      const plan = w.planAt('house', pt(x, y), x + y, true);
      if (!plan?.ok) continue;
      plan.b.owner = 'ann';
      w.place(plan.b);
      ids.push(plan.b.id);
    }
    w.commit();
    return ids;
  }
  const state = (w: World) => ({
    segs: [...w.net.segs.values()].map((s) => `${s.id}:${s.type}:${s.lanes}:${s.a}-${s.b}`).sort(),
    buildings: [...w.buildings.keys()].sort((a, b) => a - b),
  });

  it('puts the street and the buildings back when the player undoes it', () => {
    const w = sharedWorld(), houses = town(w);
    expect(houses.length).toBeGreaterThan(4);
    const before = state(w);
    const r = run(w, 'ann', road('avenue', pt(0, 0), pt(380, 0)));
    expect(r.ok, r.text).toBe(true);
    expect(w.net.nearestSeg(pt(190, 0), 2)!.seg.type).toBe('avenue');
    expect(houses.some((id) => !w.buildings.has(id))).toBe(true); // (some made way)
    expect(r.ok && r.undo!()).toBe(null);
    w.commit();
    expect(state(w)).toEqual(before);
    expect(w.net.nearestSeg(pt(190, 0), 2)!.seg.type).toBe('street');
  });

  it('leaves everything as it was when a later piece of the stroke is refused', () => {
    const w = sharedWorld();
    town(w);
    // (bob's street carries on from the end of ann's: the last piece of the stroke runs along it, which ann may not upgrade)
    expect(run(w, 'bob', road('street', pt(380, 0), pt(520, 0))).ok).toBe(true);
    const before = state(w), version = w.net.version;
    const r = run(w, 'ann', road('avenue', pt(0, 0), pt(190, 0), [pt(380, 0), pt(520, 0)]));
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/road someone else built/);
    expect(state(w)).toEqual(before);
    expect(w.net.nearestSeg(pt(100, 0), 2)!.seg.type).toBe('street');
    // (changed and changed back: the next update says so, rather than nothing having moved)
    expect(w.net.version).toBeGreaterThanOrEqual(version);
  });

  it('upgrades the rest of a stroke that starts back over the stretch made avenue already', () => {
    const w = sharedWorld();
    town(w);
    expect(run(w, 'ann', road('avenue', pt(0, 0), pt(190, 0))).ok).toBe(true);
    // (the drag carries on from where the last one ended, its first piece wholly on the avenue: that one is passed over)
    const r = run(w, 'ann', road('avenue', pt(20, 0), pt(180, 0), [pt(380, 0)]));
    expect(r.ok, r.text).toBe(true);
    expect(w.net.nearestSeg(pt(300, 0), 2)!.seg.type).toBe('avenue');
    // (and a stroke wholly on the avenue is still refused, as a single piece is)
    expect(run(w, 'ann', road('avenue', pt(20, 0), pt(180, 0), [pt(360, 0)])).text).toMatch(/already an avenue there/);
  });

  it('still refuses to undo once something has been built onto the avenue', () => {
    const w = sharedWorld();
    town(w);
    const r = run(w, 'ann', road('avenue', pt(0, 0), pt(380, 0)));
    expect(r.ok).toBe(true);
    expect(run(w, 'ann', road('street', pt(190, 0), pt(190, 150))).ok).toBe(true);
    expect(r.ok && r.undo!()).toMatch(/changed since|built onto/);
    expect(w.net.nearestSeg(pt(100, 0), 2)!.seg.type).toBe('avenue');
  });
});
