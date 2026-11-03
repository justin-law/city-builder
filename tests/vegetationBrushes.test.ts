import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as THREE from 'three';
import { straight, type V2 } from '../src/net/geometry';
import { DRAG_DRAWS, Tools } from '../src/input/tools';
import { applyCommand, type Command } from '../src/online/commands';
import { undoPlayer } from '../src/online/rollback';
import { brushDabs, DabBudget, dabWeight, energyCost, PLANTS_SKIPPED, SCULPT, STROKE_FULL } from '../src/online/shared';
import { Trees } from '../src/render/trees';
import { BRUSH_STRENGTHS, strengthOf } from '../src/world/brush';
import { addFoliage, FOLIAGE, foliageStamps, setFoliage, type FoliageKind, type FoliageStamp } from '../src/world/foliage';
import { hillHeight, HILLS, hillStamps, setHills } from '../src/world/hills';
import { buildRegion } from '../src/world/region';
import { fromSave, SAVE_VERSION, toSave } from '../src/world/save';
import { setTerrain, waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

afterEach(() => { setFoliage([]); setHills([]); setTerrain([]); }); // (one map for the whole process)

function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const plants = (kind: FoliageKind | 'clear', pts: V2[], r: number = SCULPT.plant.M, k?: number): Command => ({ t: 'plants', kind, r, pts, ...(k === undefined ? {} : { k }) });
const road = (x0: number, y0: number, x1: number, y1: number): Command => ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type: 'street', level: 0, bridge: 'auto' });

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest-');
  return w;
}

/** Open dry country, nothing built within 260 m. */
function openLand(w: World): V2 {
  for (let y = 600; y < 3000; y += 100) for (let x = -3900; x < 0; x += 100) {
    const p = { x, y };
    if (waterDepth(x, y) < -30 && waterDepth(x + 200, y + 200) < -30 && !w.firstUnder(p, 260, () => true, () => true)) return p;
  }
  throw new Error('no open land');
}

describe('brush strength', () => {
  it('holds whatever is asked for to one of the steps, none above full', () => {
    expect(BRUSH_STRENGTHS.map((s) => s.k)).toEqual([0.25, 0.5, 1]);
    expect(strengthOf(0.5)).toBe(0.5);
    expect(strengthOf(99)).toBe(1);
    expect(strengthOf(-3)).toBe(0.25);
    expect(strengthOf(0.3)).toBe(0.25);
    for (const k of [undefined, NaN, Infinity, '1', {}]) expect(strengthOf(k)).toBe(1);
  });

  it('raises and lowers by less, and costs less, on a softer brush; nothing sent goes past the full step', () => {
    const w = sharedWorld(), p = openLand(w);
    expect(run(w, 'ann', { t: 'sculpt', mode: 'raise', r: 48, pts: [p], k: 0.25 }).ok).toBe(true);
    expect(hillStamps().at(-1)!.h).toBe(HILLS.step * 0.25);
    expect(hillHeight(p.x, p.y)).toBeCloseTo(HILLS.step * 0.25, 1);
    // A modified client asks for a hundred times the step: it gets the full step, as a stamp's h shows.
    expect(run(w, 'ann', { t: 'sculpt', mode: 'raise', r: 48, pts: [p], k: 100 }).ok).toBe(true);
    expect(hillStamps().at(-1)!.h).toBe(HILLS.step);
    const q = { x: p.x + 300, y: p.y };
    const soft = w.hillPlan(q, 48, true, 0.25), full = w.hillPlan(q, 48, true);
    expect('cost' in soft && 'cost' in full && soft.cost).toBe('cost' in full && Math.round(full.cost * 0.25));
  });

  it('flattens part of the way on a softer brush, and replays the same from the stamps', () => {
    const w = sharedWorld(), p = openLand(w);
    run(w, 'ann', { t: 'sculpt', mode: 'raise', r: 80, pts: [p, p, p] });
    const was = hillHeight(p.x, p.y);
    expect(run(w, 'ann', { t: 'sculpt', mode: 'flatten', r: 48, h: 0, pts: [p], k: 0.25 }).ok).toBe(true);
    const soft = was - hillHeight(p.x, p.y);
    expect(hillStamps().at(-1)!.k).toBe(0.25);
    expect(soft).toBeCloseTo(was * HILLS.blend * 0.25, 1);
    const all = JSON.parse(JSON.stringify(hillStamps())), at = hillHeight(p.x, p.y);
    setHills([]);
    setHills(all);
    expect(hillHeight(p.x, p.y)).toBe(at);
    // Full strength leaves the stamp as it always was (no field), so old saves and new ones read alike.
    run(w, 'ann', { t: 'sculpt', mode: 'smooth', r: 48, pts: [{ x: p.x + 20, y: p.y }] });
    expect(hillStamps().at(-1)).not.toHaveProperty('k');
  });
});

describe('planting in the shared world', () => {
  it('checks what is sent: the kind, the dabs, the size, the thickness', () => {
    const w = sharedWorld(), p = openLand(w);
    expect(run(w, 'ann', plants('cactus' as FoliageKind, [p])).text).toBe('Pick what to plant.');
    expect(run(w, 'ann', plants('woods', [])).ok).toBe(false);
    expect(run(w, 'ann', plants('woods', Array.from({ length: SCULPT.maxPts + 1 }, () => p))).ok).toBe(false);
    expect(run(w, 'ann', plants('woods', [{ x: NaN, y: 0 }])).ok).toBe(false);
    expect(run(w, 'ann', { t: 'plants', kind: 'woods', r: 32, pts: 'here' as unknown as V2[] }).ok).toBe(false);
    expect(foliageStamps()).toHaveLength(0);
    // Too big a brush is held to the largest size, too small to the smallest; too thick to the thickest.
    expect(run(w, 'ann', plants('woods', [p], 5000, 50)).ok).toBe(true);
    expect(foliageStamps().at(-1)).toMatchObject({ r: SCULPT.plant.L, kind: 'woods', by: 'ann' });
    expect(foliageStamps().at(-1)).not.toHaveProperty('d');
    expect(run(w, 'ann', plants('pines', [{ x: p.x + 200, y: p.y }], 1, 0.5)).ok).toBe(true);
    expect(foliageStamps().at(-1)).toMatchObject({ r: SCULPT.plant.S, d: 0.5 });
    expect(energyCost(plants('woods', [p]))).toBe(1);
    expect(energyCost(plants('woods', Array.from({ length: 16 }, () => p)))).toBe(2);
  });

  it('will not spend a stamp where nothing can grow', () => {
    const w = sharedWorld(), p = openLand(w);
    // (the sea lies east)
    expect(run(w, 'ann', plants('woods', [{ x: 4800, y: 0 }])).ok).toBe(false);
    expect(foliageStamps()).toHaveLength(0);
    // Half on a street is fine: the brush may sweep over it (the plants themselves keep off: see below).
    run(w, 'ann', road(p.x, p.y - 200, p.x, p.y + 200));
    expect(run(w, 'bob', plants('woods', [p])).ok).toBe(true);
    // Clearing asks nothing of the ground, and touches no road or building.
    const roads = w.net.segs.size, lots = w.buildings.size;
    expect(run(w, 'ann', plants('clear', [{ x: 4800, y: 0 }])).ok).toBe(true);
    expect([w.net.segs.size, w.buildings.size]).toEqual([roads, lots]);
    expect(w.plantRoom({ x: 4800, y: 0 }, 32)).toBe(false);
    expect(w.plantRoom({ x: p.x + 150, y: p.y }, 32)).toBe(true);
  });

  it('leaves what someone else planted, and the map\'s own parks; a guest\'s gives way to the signed in', () => {
    const w = sharedWorld(), p = openLand(w), far = { x: p.x + 200, y: p.y };
    run(w, 'ann', plants('woods', [p]));
    const n = foliageStamps().length;
    expect(run(w, 'bob', plants('clear', [p]))).toMatchObject({ ok: false, text: PLANTS_SKIPPED });
    expect(run(w, 'bob', plants('pines', [{ x: p.x + 30, y: p.y }]))).toMatchObject({ ok: false, text: PLANTS_SKIPPED });
    expect(foliageStamps()).toHaveLength(n);
    // Part of Bob's stroke is on open ground: that goes through.
    expect(run(w, 'bob', plants('pines', [p, far]))).toMatchObject({ ok: true, text: PLANTS_SKIPPED });
    expect(foliageStamps()).toHaveLength(n + 1);
    // Ann may change her own.
    expect(run(w, 'ann', plants('clear', [p])).ok).toBe(true);
    // A guest's: for the signed in to change, not for another guest.
    const g = { x: p.x, y: p.y + 200 };
    run(w, 'guest-gus', plants('flowers', [g]));
    expect(run(w, 'guest-gil', plants('clear', [g])).text).toBe(PLANTS_SKIPPED);
    expect(run(w, 'cat', plants('clear', [g])).ok).toBe(true);
    // A stamp of the map's own has no planter: nobody's to change.
    const park = { x: p.x + 100, y: p.y + 220 };
    addFoliage({ ...park, r: 48, kind: 'woods' });
    expect(run(w, 'ann', plants('clear', [park])).text).toBe(PLANTS_SKIPPED);
  });

  it('holds each player, and the region, to so many stamps', () => {
    const w = sharedWorld(), p = openLand(w), other = { x: p.x + 200, y: p.y };
    const mine: FoliageStamp[] = Array.from({ length: FOLIAGE.perPlayer - 1 }, () => ({ x: p.x, y: p.y, r: 16, kind: 'clear', by: 'ann' }));
    setFoliage(mine);
    // One left: a stroke of two makes one, and says why.
    const r = run(w, 'ann', plants('woods', [other, { x: other.x + 10, y: other.y }]));
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/as much as one player may/);
    expect(foliageStamps().filter((s) => s.by === 'ann')).toHaveLength(FOLIAGE.perPlayer);
    expect(run(w, 'ann', plants('woods', [{ x: other.x + 40, y: other.y }])).ok).toBe(false);
    expect(run(w, 'bob', plants('woods', [{ x: p.x, y: p.y + 200 }]))).toMatchObject({ ok: true }); // (others still can)
    setFoliage(Array.from({ length: FOLIAGE.maxStamps }, () => ({ x: p.x, y: p.y, r: 16, kind: 'clear' as const, by: 'cat' })));
    expect(run(w, 'bob', plants('woods', [{ x: p.x, y: p.y + 200 }])).text).toMatch(/planted as much as it can be/);
  });

  it('sends the stamps to everyone, takes a stroke back in one undo, and keeps them in the save without a new version', () => {
    const w = sharedWorld(), p = openLand(w);
    const r = run(w, 'ann', plants('flowers', [p, { x: p.x + 30, y: p.y }], 32, 0.25));
    expect(r).toMatchObject({ ok: true, terrain: true, foliage: true });
    expect(foliageStamps()).toHaveLength(2);
    expect(r.ok && r.undo!()).toBeNull();
    expect(foliageStamps()).toHaveLength(0);
    run(w, 'ann', plants('flowers', [p], 32, 0.25));
    expect(SAVE_VERSION).toBe(11);
    const save = JSON.parse(JSON.stringify(toSave(w, 'blank', 0)));
    setFoliage([]);
    fromSave(save, new World());
    expect(foliageStamps()).toEqual([{ x: p.x, y: p.y, r: 32, kind: 'flowers', d: 0.25, by: 'ann' }]);
    // A moderator's clean-up of a player takes their planting too.
    w.plots!.as('ann');
    expect(undoPlayer(w, 'ann').plants).toBe(1);
    expect(foliageStamps()).toHaveLength(0);
  });

  it('counts a large brush for more of the budgets, however it is sent', () => {
    expect(dabWeight(SCULPT.hill.S, SCULPT.hill.M)).toBe(1);
    expect(dabWeight(SCULPT.plant.L, SCULPT.plant.M)).toBe(4);
    expect(brushDabs(plants('woods', [{ x: 0, y: 0 }, { x: 1, y: 1 }], SCULPT.plant.L))).toBe(8);
    // (a huge radius is counted as the largest size it will be held to, not refused and not cheap)
    expect(brushDabs(plants('woods', [{ x: 0, y: 0 }], 1e9))).toBe(4);
    expect(brushDabs({ t: 'sculpt', mode: 'raise', r: 48, pts: [{ x: 0, y: 0 }] })).toBe(1);
    expect(brushDabs({ t: 'skip' })).toBeNull();
    const b = new DabBudget(), t = 1_000_000, cmd = plants('woods', [{ x: 0, y: 0 }], SCULPT.plant.L);
    let n = 0;
    while (b.take('ann', brushDabs(cmd)!, t)) n++;
    expect(n).toBe(SCULPT.perMinute / 4);
  });
});

describe('painting from the tool', () => {
  it('paints when a mouse drags the planting brush (it used to move the map)', () => {
    expect(DRAG_DRAWS).toContain('plant');
  });

  type Fake = Record<string, unknown> & { sculptQueue: unknown; flushSculpt(): void };
  const proto = Tools.prototype as unknown as { queueDab(p: V2): void; paintTerrain(p: V2): void; spendDab(): boolean; flushSculpt(): void };
  const fake = (over: Record<string, unknown>, sent: Command[], msgs: string[] = []): Fake => {
    const f: Fake = { tool: 'plant', foliage: 'woods', brush: 32, strength: 1, levelTo: 0, sculptQueue: null, lastStamp: null, strokeDabs: 0, strokeFull: false,
      remote: (c: Command) => sent.push(c), ev: { onMessage: (m: string) => msgs.push(m) }, sculptBatch: true,
      flushSculpt: () => proto.flushSculpt.call(f), spendDab: () => proto.spendDab.call(f), stampBrush: (p: V2) => proto.queueDab.call(f, p), ...over };
    return f;
  };

  it('sends planting as runs of dabs, with its thickness, and leaves it out at full', () => {
    vi.useFakeTimers();
    try {
      const sent: Command[] = [], f = fake({ strength: 0.5 }, sent);
      proto.queueDab.call(f, { x: 1.4, y: 2.6 });
      expect(sent).toHaveLength(0);
      vi.advanceTimersByTime(500);
      expect(sent).toEqual([{ t: 'plants', kind: 'woods', r: 32, pts: [{ x: 1, y: 3 }], k: 0.5 }]);
      // A change of kind, or of strength, starts a command of its own.
      proto.queueDab.call(f, { x: 0, y: 0 });
      f.foliage = 'clear';
      proto.queueDab.call(f, { x: 5, y: 0 });
      f.flushSculpt();
      expect(sent[1]).toMatchObject({ kind: 'woods', k: 0.5 });
      expect(sent[2]).toEqual({ t: 'plants', kind: 'clear', r: 32, pts: [{ x: 5, y: 0 }] });
    } finally { vi.useRealTimers(); }
  });

  it('stops a stroke at its budget, sooner with a large brush, and says so once', () => {
    vi.useFakeTimers();
    try {
      const count = (brush: number) => {
        const sent: Command[] = [], msgs: string[] = [], f = fake({ brush }, sent, msgs);
        proto.paintTerrain.call(f, { x: 0, y: 0 });
        for (let k = 1; k < 30; k++) proto.paintTerrain.call(f, { x: k * 1000, y: 0 }); // (a very long drag)
        f.flushSculpt();
        expect(msgs).toEqual([STROKE_FULL]);
        return sent.reduce((n, c) => n + (c as Extract<Command, { t: 'plants' }>).pts.length, 0);
      };
      expect(count(SCULPT.plant.M)).toBe(SCULPT.perStroke);
      expect(count(SCULPT.plant.L)).toBe(SCULPT.perStroke / 4);
    } finally { vi.useRealTimers(); }
  });
});

describe('what is drawn', () => {
  const view = (mpp = 0.5) => ({ metresPerPixel: mpp, groundBounds: () => ({ x0: 0, x1: 0, y0: 0, y1: 0 }) });
  type Inside = { planted: Map<number, { near: THREE.InstancedMesh[] }> };
  /** Where the plants stand (the spots of every near mesh). */
  const standing = (t: Trees) => {
    const out: V2[] = [];
    for (const p of (t as unknown as Inside).planted.values()) for (const m of p.near) {
      const a = m.instanceMatrix.array;
      for (let i = 0; i < m.count; i++) out.push({ x: a[i * 16 + 12], y: -a[i * 16 + 14] });
    }
    return out;
  };
  const update = (t: Trees, w: World) => { t.update(w.net, w.buildings, w.buildings.size); t.frame(view(), true); };

  it('keeps plants off roads, lots and water, wherever the brush swept', () => {
    const w = sharedWorld(), p = openLand(w), t = new Trees();
    run(w, 'ann', road(p.x, p.y - 150, p.x, p.y + 150));
    run(w, 'ann', { t: 'place', kind: 'park', p: { x: p.x + 30, y: p.y } });
    const lot = [...w.buildings.values()].find((b) => b.owner === 'ann')!;
    w.plantFoliage(p, 64, 'woods');
    w.plantFoliage({ x: p.x + 30, y: p.y }, 64, 'flowers');
    w.plantFoliage({ x: 4800, y: 0 }, 64, 'pines'); // (the sea)
    update(t, w);
    const spots = standing(t);
    expect(spots.length).toBeGreaterThan(100);
    for (const q of spots) {
      expect(w.net.nearestSeg(q, 0)).toBeNull();
      expect(waterDepth(q.x, q.y)).toBeLessThan(-3);
      expect(w.buildingAt(q)?.id).not.toBe(lot.id);
    }
  });

  it('plants fewer on a thinner setting, on the same spots; clearing takes them away', () => {
    const w = sharedWorld(), p = openLand(w), t = new Trees();
    w.plantFoliage(p, 64, 'bushes');
    update(t, w);
    const dense = standing(t);
    setFoliage([]);
    update(t, w);
    expect(standing(t)).toHaveLength(0);
    w.plantFoliage(p, 64, 'bushes', 0.25);
    update(t, w);
    const sparse = standing(t);
    expect(sparse.length).toBeGreaterThan(0);
    expect(sparse.length).toBeLessThan(dense.length * 0.4);
    const key = (q: V2) => `${q.x.toFixed(2)},${q.y.toFixed(2)}`, was = new Set(dense.map(key));
    for (const q of sparse) expect(was.has(key(q))).toBe(true);
    w.plantFoliage(p, 80, 'clear');
    update(t, w);
    expect(standing(t)).toHaveLength(0);
  });

  it('replants only the tile under a new stamp, leaving the rest of the map\'s meshes alone', () => {
    const w = sharedWorld(), p = openLand(w), t = new Trees();
    const inside = t as unknown as Inside;
    w.plantFoliage(p, 64, 'woods');
    w.plantFoliage({ x: p.x + 1500, y: p.y }, 64, 'woods');
    update(t, w);
    expect(inside.planted.size).toBeGreaterThanOrEqual(2);
    const before = new Map(inside.planted);
    // A dab in the middle of a tile, away from the others.
    const tile = 500, q = { x: Math.floor(p.x / tile) * tile + 250, y: Math.floor(p.y / tile) * tile + 250 };
    w.plantFoliage(q, 16, 'pines');
    t.update(w.net, w.buildings, w.buildings.size);
    t.frame(view(), true);
    const changed = [...inside.planted].filter(([k, v]) => before.get(k) !== v);
    expect(changed.length).toBeLessThanOrEqual(1 + 1); // (its own tile: at most one neighbour within reach)
    expect(changed.length).toBeLessThan(before.size + 1);
    expect(standing(t).length).toBeGreaterThan(0);
    // An undo (a stamp gone from the list) starts again, and comes out the same as never having planted it.
    const sw = [...foliageStamps()];
    setFoliage(sw.slice(0, -1));
    update(t, w);
    const redone = standing(t).length;
    setFoliage([]);
    update(t, w);
    setFoliage(sw.slice(0, -1));
    update(t, w);
    expect(standing(t)).toHaveLength(redone);
  });

  it('waits a moment between replanting, and only so many tiles a frame', () => {
    const w = sharedWorld(), p = openLand(w), t = new Trees(), inside = t as unknown as Inside;
    update(t, w);
    t.frame(view());
    for (let k = 0; k < 5; k++) w.plantFoliage({ x: p.x + k * 800, y: p.y }, 16, 'woods');
    t.update(w.net, w.buildings, w.buildings.size);
    const when = vi.spyOn(performance, 'now');
    try {
      when.mockReturnValue(1e7);
      expect(t.frame(view())).toBe(true);
      const n = inside.planted.size;
      expect(n).toBeLessThanOrEqual(2);
      t.frame(view()); // (straight after: not yet)
      expect(inside.planted.size).toBe(n);
      when.mockReturnValue(1e7 + 1000);
      t.frame(view());
      expect(inside.planted.size).toBeGreaterThan(n);
    } finally { when.mockRestore(); }
  });
});
