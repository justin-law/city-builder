import { afterEach, describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { undoPlayer } from '../src/online/rollback';
import { applyCommand, type Command } from '../src/online/commands';
import { Trees } from '../src/render/trees';
import { compactFoliage, compactHills, foliageNearlyFull, hillsNearlyFull, StampCompactor } from '../src/world/compact';
import { FOLIAGE, foliageStamps, setFoliage, type FoliageStamp } from '../src/world/foliage';
import { hillGrid, HILLS, hillStamps, setHills, type HillStamp } from '../src/world/hills';
import { buildRegion } from '../src/world/region';
import { fromSave, SAVE_VERSION, toSave } from '../src/world/save';
import { setTerrain, waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

afterEach(() => { setFoliage([]); setHills([]); setTerrain([]); });

/** A repeatable random number, 0 to 1. */
const rng = (seed: number) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

/** Every plant and wild tree drawn in a part of the map, sorted. */
function drawn(w: World, hills: readonly HillStamp[], plants: readonly FoliageStamp[]): { planted: string[]; wild: string[] } {
  setHills(copy(hills));
  setFoliage(copy(plants));
  const t = new Trees();
  const view = { metresPerPixel: 0.5, groundBounds: () => ({ x0: -2000, x1: -500, y0: -2000, y1: -500 }) };
  t.update(w.net, w.buildings, 1, undefined, hillStamps());
  t.frame(view, true);
  t.frame(view, true);
  const spots = (m: THREE.InstancedMesh) => { const a = m.instanceMatrix.array, out: string[] = []; for (let i = 0; i < m.count; i++) out.push(`${a[i * 16 + 12].toFixed(2)},${a[i * 16 + 13].toFixed(2)},${a[i * 16 + 14].toFixed(2)}`); return out; };
  const inside = t as unknown as { planted: Map<number, { near: THREE.InstancedMesh[] }>; tiles: ({ near: THREE.InstancedMesh[] } | undefined)[] };
  const planted = [...inside.planted.values()].flatMap((p) => p.near.flatMap(spots)).sort();
  const wild = inside.tiles.flatMap((p) => (p ? p.near.flatMap(spots) : [])).sort();
  return { planted, wild };
}

/** The field the hill stamps make, cell by cell. */
function heights(list: readonly HillStamp[]): number[] {
  setHills([]);
  setHills(copy(list));
  const { f, n } = hillGrid(), out: number[] = [];
  const at = (x: number) => Math.round((x + (n - 1) * 4) / 8);
  for (let j = at(-2200); j <= at(-300); j++) for (let i = at(-2200); i <= at(-300); i++) out.push(f ? f.get(i, j) : 0);
  return out;
}
const sameHeights = (a: number[], b: number[]) => { expect(a.length).toBe(b.length); for (let k = 0; k < a.length; k++) if (Math.abs(a[k] - b[k]) > 2e-3) expect([k, a[k]]).toEqual([k, b[k]]); };

/** Open dry country, nothing built within 260 m. */
function openLand(w: World): { x: number; y: number } {
  for (let y = 600; y < 3000; y += 100) for (let x = -3900; x < 0; x += 100) {
    if (waterDepth(x, y) < -30 && waterDepth(x + 200, y + 200) < -30 && !w.firstUnder({ x, y }, 260, () => true, () => true)) return { x, y };
  }
  throw new Error('no open land');
}

describe('compacting the planting list', () => {
  const s = (x: number, y: number, r: number, kind: FoliageStamp['kind'], by?: string): FoliageStamp => ({ x, y, r, kind, ...(by ? { by } : {}) });

  it('drops what the same player repainted or cleared later, whole, and keeps the rest in order', () => {
    const a = s(-1000, -1000, 32, 'woods', 'ann'), b = s(-1000, -1000, 40, 'pines', 'ann'), c = s(-1400, -1000, 32, 'woods', 'ann'), d = s(-1400, -1000, 32, 'clear', 'ann');
    const left = s(-1700, -1000, 32, 'flowers', 'ann'), part = s(-1680, -1000, 32, 'clear', 'ann');
    const out = compactFoliage([a, b, c, d, left, part]);
    expect(out).toEqual([b, d, left, part]);
    expect(out[0]).toBe(b); // (the same objects: an undo still waiting looks for them)
  });

  it('counts only the same player\'s later stamps, so undoing someone leaves what they painted over', () => {
    const w = new World();
    const ann = s(-1000, -1000, 32, 'woods', 'ann'), gus = s(-1000, -1000, 48, 'clear', 'guest-gus');
    expect(compactFoliage([ann, gus])).toEqual([ann, gus]);
    w.plots = null;
    // Planting of the map's own is covered only by the map's own.
    const map = s(-1000, -1000, 32, 'woods');
    expect(compactFoliage([map, ann])).toEqual([map, ann]);
    expect(compactFoliage([map, s(-1000, -1000, 48, 'pines')])).toHaveLength(1);
  });

  it('leaves what may yet be undone, and does not count it as covering anything', () => {
    const old = s(-1000, -1000, 32, 'woods', 'ann'), young = s(-1000, -1000, 48, 'clear', 'ann');
    expect(compactFoliage([old, young], (x) => x !== young)).toEqual([old, young]);
    expect(compactFoliage([old, young])).toEqual([young]);
  });

  it('draws exactly the same, plants and wild trees, for a long random history', () => {
    const w = new World(), r = rng(7), list: FoliageStamp[] = [], who = ['ann', 'bob', undefined];
    const kinds = ['woods', 'pines', 'bushes', 'flowers', 'clear'] as const;
    for (let k = 0; k < 600; k++) {
      const by = who[Math.floor(r() * 3)];
      list.push({ x: Math.round(-1900 + r() * 1300), y: Math.round(-1900 + r() * 1300), r: [16, 32, 64][Math.floor(r() * 3)], kind: kinds[Math.floor(r() * 5)], ...(r() < 0.3 ? { d: 0.5 } : {}), ...(by ? { by } : {}) });
    }
    // (and a stroke painted twice, and one painted and cleared: the usual way to come by a stamp to drop)
    for (let k = 0; k < 40; k++) list.push({ x: -1500 + k * 16, y: -1500, r: 32, kind: 'woods', by: 'ann' });
    for (let k = 0; k < 40; k++) list.push({ x: -1500 + k * 16, y: -1500, r: 32, kind: k < 20 ? 'pines' : 'clear', by: 'ann' });
    const out = compactFoliage(list);
    expect(out.length).toBeLessThan(list.length - 30);
    expect(drawn(w, [], out)).toEqual(drawn(w, [], list));
    expect(compactFoliage(out)).toEqual(out); // (once is enough)
  });

  it('frees a player\'s share, and takes the same away when that player is undone', () => {
    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    w.plots!.isGuest = () => false;
    const stroke = (kind: FoliageStamp['kind'], by: string): FoliageStamp[] => Array.from({ length: 100 }, (_, k) => ({ x: -1500 + k * 8, y: -1500, r: 32, kind, by }));
    const mine = [...stroke('woods', 'ann'), ...stroke('pines', 'bob'), ...stroke('flowers', 'ann')];
    const out = compactFoliage(mine);
    expect(out.filter((x) => x.by === 'ann')).toHaveLength(100);
    expect(out.filter((x) => x.by === 'bob')).toHaveLength(100);
    // Undoing either player comes out the same with or without the compaction.
    setFoliage(mine);
    undoPlayer(w, 'ann');
    const a = copy(foliageStamps());
    setFoliage(out);
    undoPlayer(w, 'ann');
    expect(drawn(w, [], foliageStamps())).toEqual(drawn(w, [], a));
    setFoliage(mine);
    undoPlayer(w, 'bob');
    const b = copy(foliageStamps());
    setFoliage(out);
    undoPlayer(w, 'bob');
    expect(drawn(w, [], foliageStamps())).toEqual(drawn(w, [], b));
  });
});

describe('compacting the hill list', () => {
  const raise = (x: number, y: number, r = 48, by?: string): HillStamp => ({ x, y, r, h: HILLS.step, ...(by ? { by } : {}) });
  const lower = (x: number, y: number, r = 48): HillStamp => ({ x, y, r, h: -HILLS.step });

  it('takes out a hill raised and taken back to the plain, leaving one stamp to keep the trees off', () => {
    const list = [raise(-1000, -1000, 48, 'ann'), raise(-1000, -1000, 48, 'ann'), lower(-1000, -1000), lower(-1000, -1000), lower(-1000, -1000)];
    const out = compactHills(list);
    expect(out).toEqual([{ x: -1000, y: -1000, r: 48, h: 0, by: 'ann' }]);
    sameHeights(heights(out), heights(list));
  });

  it('leaves a hill still standing, and everything that touched it', () => {
    const list = [raise(-1000, -1000), raise(-1000, -1000), lower(-1000, -1000), { x: -990, y: -1000, r: 48, h: 0, op: 'smooth' as const }];
    expect(compactHills(list)).toEqual(list);
  });

  it('keeps one group\'s history when another beside it goes', () => {
    const near = raise(-1000, -1000), gone = [raise(-1600, -1000), lower(-1600, -1000), lower(-1600, -1000)];
    const out = compactHills([near, ...gone]);
    expect(out).toHaveLength(2);
    expect(out[0]).toBe(near);
    expect(out[1].h).toBe(0);
  });

  it('leaves a group with a stamp that may yet be undone', () => {
    // (what may be undone is always the newest: here, the last two)
    const a = lower(-1000, -1000), b = lower(-1000, -1000), list = [raise(-1000, -1000), a, b];
    expect(compactHills(list, (s) => s !== a && s !== b)).toEqual(list);
    expect(compactHills(list)).toHaveLength(1);
    // The raise and its lowering are gone but for the wild trees: a stamp still to be undone can't be what keeps them off.
    const young = lower(-1000, -1000), out = compactHills([raise(-1000, -1000), lower(-1000, -1000), lower(-1000, -1000), young], (s) => s !== young);
    expect(out).toHaveLength(2);
    expect(out[0].h).toBe(0);
    expect(out[1]).toBe(young);
  });

  it('gives the same field and the same wild trees for a long random history', () => {
    const w = new World(), r = rng(11), list: HillStamp[] = [];
    for (let k = 0; k < 500; k++) {
      const x = Math.round(-2000 + r() * 1500), y = Math.round(-2000 + r() * 1500), q = r(), rad = [24, 48, 80][Math.floor(r() * 3)];
      if (q < 0.35) list.push({ x, y, r: rad, h: HILLS.step * [0.25, 0.5, 1][Math.floor(r() * 3)], by: 'ann' });
      else if (q < 0.7) list.push({ x, y, r: rad, h: -HILLS.step, by: 'bob' });
      else if (q < 0.85) list.push({ x, y, r: rad, h: r() * 10, op: 'flat', ...(r() < 0.5 ? { k: 0.5 } : {}) });
      else list.push({ x, y, r: rad, h: 0, op: 'smooth' });
    }
    // (and places raised and flattened right back down, many times over)
    for (let k = 0; k < 30; k++) {
      const x = -1900 + k * 40, y = -600;
      list.push(raise(x, y), raise(x, y), lower(x, y), lower(x, y), lower(x, y));
    }
    const out = compactHills(list);
    expect(out.length).toBeLessThan(list.length);
    sameHeights(heights(out), heights(list));
    expect(drawn(w, out, []).wild).toEqual(drawn(w, list, []).wild);
    expect(compactHills(out)).toHaveLength(out.length); // (once is enough)
  });
});

describe('running it on the server', () => {
  it('leaves the undo window alone, then frees what is settled; old undos keep working', () => {
    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    w.plots!.isGuest = () => false;
    w.plots!.as('ann');
    const c = new StampCompactor(10 * 60_000), t0 = 1e9;
    const pts = [openLand(w)];
    const cmd: Command = { t: 'plants', kind: 'woods', r: 32, pts };
    const first = applyCommand(w, cmd);
    c.note([...foliageStamps()], t0);
    const n = foliageStamps().length;
    const second = applyCommand(w, cmd);
    c.note(foliageStamps().slice(n), t0 + 1000);
    expect(foliageStamps()).toHaveLength(2);
    // Inside the window: nothing goes, and the undo of each still works.
    expect(c.run(t0 + 60_000, 'foliage')).toEqual({ foliage: 0, hills: 0 });
    expect(foliageStamps()).toHaveLength(2);
    expect(second.ok && second.undo!()).toBeNull();
    const third = applyCommand(w, cmd);
    c.note(foliageStamps().slice(1), t0 + 2000);
    // The minute isn't up: a full list runs it only so often.
    expect(c.run(t0 + 90_000, 'foliage')).toEqual({ foliage: 0, hills: 0 });
    expect(c.run(t0 + 11 * 60_000, 'foliage')).toEqual({ foliage: 1, hills: 0 });
    expect(foliageStamps()).toHaveLength(1);
    // What was dropped says so; what stayed can still be undone.
    expect(first.ok && first.undo!()).toMatch(/changed since/);
    expect(third.ok && third.undo!()).toBeNull();
  });

  it('does not bother everyone for a stamp or two, unless a list is full; and does nothing when nothing changed', () => {
    const c = new StampCompactor(0);
    const repeat = (n: number) => Array.from({ length: n }, (): FoliageStamp => ({ x: -1000, y: -1000, r: 32, kind: 'woods', by: 'ann' }));
    setFoliage(repeat(10));
    expect(c.run(1e9)).toEqual({ foliage: 0, hills: 0 });
    expect(foliageStamps()).toHaveLength(10);
    expect(c.run(1e9 + 60_001, 'foliage')).toEqual({ foliage: 9, hills: 0 });
    setFoliage(repeat(50));
    expect(c.run(1e9 + 60_002)).toEqual({ foliage: 49, hills: 0 });
    expect(c.run(1e9 + 60_003)).toEqual({ foliage: 0, hills: 0 });
  });

  it('notices when a player or the region is nearly out of room', () => {
    setFoliage(Array.from({ length: FOLIAGE.perPlayer - 1 }, () => ({ x: 0, y: 0, r: 16, kind: 'clear' as const, by: 'ann' })));
    expect(foliageNearlyFull('ann')).toBe(true);
    expect(foliageNearlyFull('bob')).toBe(false);
    setHills(Array.from({ length: HILLS.perPlayer - 1 }, () => ({ x: -1000, y: -1000, r: 24, h: 0, by: 'ann' })));
    expect(hillsNearlyFull('ann')).toBe(true);
    expect(hillsNearlyFull('bob')).toBe(false);
  });

  it('holds each player to their share of hills, marked with who made them, and frees it once they are gone', () => {
    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    w.plots!.isGuest = () => false;
    w.plots!.as('ann');
    const p = { x: -3000, y: 1500 };
    setHills(Array.from({ length: HILLS.perPlayer - 1 }, () => ({ x: p.x + 300, y: p.y, r: 24, h: 0, by: 'ann' })));
    const r = applyCommand(w, { t: 'sculpt', mode: 'raise', r: 48, pts: [p, { x: p.x, y: p.y + 60 }] });
    expect(r.ok && r.text).toMatch(/as much ground as one player may/);
    expect(hillStamps().at(-1)!.by).toBe('ann');
    expect(applyCommand(w, { t: 'sculpt', mode: 'raise', r: 48, pts: [{ x: p.x, y: p.y + 120 }] }).ok).toBe(false);
    setHills(compactHills(hillStamps()));
    expect(hillStamps().filter((s) => s.by === 'ann').length).toBeLessThan(5);
    expect(applyCommand(w, { t: 'sculpt', mode: 'raise', r: 48, pts: [{ x: p.x, y: p.y + 120 }] }).ok).toBe(true);
  });

  it('survives the wire and the save unchanged, with no new save version', () => {
    const w = new World();
    const list = compactFoliage([{ x: 0, y: 0, r: 32, kind: 'woods', by: 'ann' }, { x: 0, y: 0, r: 32, kind: 'clear', by: 'ann' }]);
    setFoliage(copy(list));
    setHills(compactHills([{ x: -1000, y: -1000, r: 48, h: 6, by: 'ann' }, { x: -1000, y: -1000, r: 48, h: -6 }, { x: -1000, y: -1000, r: 48, h: -6 }]));
    expect(hillStamps()).toEqual([{ x: -1000, y: -1000, r: 48, h: 0, by: 'ann' }]);
    expect(SAVE_VERSION).toBe(11);
    const save = copy(toSave(w, 'blank', 0));
    setFoliage([]); setHills([]);
    fromSave(save, new World());
    expect(foliageStamps()).toEqual(list);
    expect(hillStamps()).toEqual([{ x: -1000, y: -1000, r: 48, h: 0, by: 'ann' }]);
  });
});
