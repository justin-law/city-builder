import { afterEach, describe, expect, it, vi } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { Tools } from '../src/input/tools';
import { applyCommand, type Command, type SculptMode } from '../src/online/commands';
import { DabBudget, SCULPT, SCULPT_SKIPPED, energyCost } from '../src/online/shared';
import { addHill, hillHeight, hillStamps, setHills, type HillStamp } from '../src/world/hills';
import { buildRegion } from '../src/world/region';
import { setTerrain, waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

afterEach(() => { setHills([]); setTerrain([]); }); // (the hills and the water are one map for the whole process)

/** What the server does with a command from a player. */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const road = (x0: number, y0: number, x1: number, y1: number): Command => ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type: 'street', level: 0, bridge: 'auto' });
const sculpt = (mode: SculptMode, pts: V2[], r: number = SCULPT.hill.M, h?: number): Command => ({ t: 'sculpt', mode, r, pts, ...(h === undefined ? {} : { h }) });

/** The shared world, with guests named guest-.... */
function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest-');
  return w;
}

/** Open dry country, nothing built within 260 m: somewhere to try the brushes. */
function openLand(w: World): V2 {
  for (let y = 600; y < 3000; y += 100) for (let x = -3900; x < 0; x += 100) {
    const p = { x, y };
    if (waterDepth(x, y) < -30 && waterDepth(x + 200, y + 200) < -30 && !w.firstUnder(p, 260, () => true, () => true)) return p;
  }
  throw new Error('no open land');
}

describe('the shared world\'s terrain brushes', () => {
  it('checks what is sent: the brush, the dabs (so many at a time) and the size', () => {
    const w = sharedWorld(), p = openLand(w);
    expect(run(w, 'ann', { t: 'sculpt', mode: 'explode' as SculptMode, r: 48, pts: [p] }).text).toBe('No such brush.');
    expect(run(w, 'ann', sculpt('raise', [])).ok).toBe(false);
    expect(run(w, 'ann', sculpt('raise', Array.from({ length: SCULPT.maxPts + 1 }, () => p))).ok).toBe(false);
    expect(run(w, 'ann', sculpt('raise', [{ x: NaN, y: 0 }])).ok).toBe(false);
    expect(run(w, 'ann', { t: 'sculpt', mode: 'raise', r: 48, pts: 'here' as unknown as V2[] }).ok).toBe(false);
    expect(hillStamps()).toHaveLength(0);
    // Too big a brush is held to the largest size, too small to the smallest.
    expect(run(w, 'ann', sculpt('raise', [p], 5000)).ok).toBe(true);
    expect(hillStamps().at(-1)!.r).toBe(SCULPT.hill.L);
    expect(run(w, 'ann', sculpt('dig', [{ x: p.x + 200, y: p.y }], 1)).ok).toBe(true);
    // A stroke costs a little energy, more for more dabs.
    expect(energyCost(sculpt('raise', [p]))).toBe(1);
    expect(energyCost(sculpt('raise', Array.from({ length: 16 }, () => p)))).toBe(2);
  });

  it('raises, lowers, flattens and smooths open land, and fills and digs water', () => {
    const w = sharedWorld(), p = openLand(w);
    expect(run(w, 'ann', sculpt('raise', [p, p, p])).ok).toBe(true);
    const top = hillHeight(p.x, p.y);
    expect(top).toBeGreaterThan(15);
    expect(run(w, 'ann', sculpt('lower', [p])).ok).toBe(true);
    expect(hillHeight(p.x, p.y)).toBeLessThan(top);
    // Flatten levels towards the height it is given; smoothing takes the top off a peak.
    const q = { x: p.x + 20, y: p.y }, was = hillHeight(q.x, q.y);
    expect(run(w, 'ann', sculpt('flatten', [q, q, q], SCULPT.hill.S, 2)).ok).toBe(true);
    expect(Math.abs(hillHeight(q.x, q.y) - 2)).toBeLessThan(Math.abs(was - 2) * 0.5);
    const peak = hillHeight(p.x - 30, p.y);
    expect(run(w, 'ann', sculpt('smooth', [{ x: p.x - 30, y: p.y }])).ok).toBe(true);
    expect(hillHeight(p.x - 30, p.y)).toBeLessThan(peak);
    // Water: dug out, then filled in again.
    const lake = { x: p.x + 180, y: p.y + 180 };
    expect(run(w, 'ann', sculpt('dig', [lake], SCULPT.water.M)).ok).toBe(true);
    expect(waterDepth(lake.x, lake.y)).toBeGreaterThan(0);
    expect(run(w, 'ann', sculpt('fill', [lake], SCULPT.water.M)).ok).toBe(true);
    expect(waterDepth(lake.x, lake.y)).toBeLessThan(0);
    // Smoothing flat land does nothing, and says so.
    expect(run(w, 'ann', sculpt('smooth', [{ x: p.x - 240, y: p.y - 240 }])).text).toBe('That is flat already.');
  });

  it('skips the dabs over someone else\'s road, and does the rest', () => {
    const w = sharedWorld(), p = openLand(w);
    run(w, 'ann', sculpt('raise', [p, p]));
    expect(run(w, 'ann', road(p.x + 75, p.y - 150, p.x + 75, p.y + 150)).ok).toBe(true);
    const n = hillStamps().length;
    // Bob's stroke runs from the hill (open land: his to shape) over Ann's street: the dab on the street is left out.
    const r = run(w, 'bob', sculpt('lower', [p, { x: p.x + 75, y: p.y }]));
    expect(r).toMatchObject({ ok: true, text: SCULPT_SKIPPED });
    expect(hillStamps()).toHaveLength(n + 1);
    expect(hillStamps().at(-1)!.x).toBe(p.x);
    // All of it over her street: nothing done.
    expect(run(w, 'bob', sculpt('lower', [{ x: p.x + 60, y: p.y }, { x: p.x + 75, y: p.y + 40 }]))).toMatchObject({ ok: false, text: SCULPT_SKIPPED });
    expect(hillStamps()).toHaveLength(n + 1);
    // Ann may lower her own hill beside her own street.
    expect(run(w, 'ann', sculpt('lower', [{ x: p.x + 40, y: p.y }])).ok).toBe(true);
    // The map's own roads are nobody's to dig under.
    const avenue = w.net.nearestSeg({ x: -3300, y: 0 }, 6)!.seg, at = w.net.pointAt(avenue, 0.5);
    expect(run(w, 'ann', sculpt('dig', [at], SCULPT.water.S)).text).toBe(SCULPT_SKIPPED);
  });

  it('lets a signed-in player shape the ground round a guest\'s work, and a guest only round their own', () => {
    const w = sharedWorld(), p = openLand(w);
    run(w, 'ann', sculpt('raise', [p, p]));
    // A guest's street and a signed-in player's, each beside a hill.
    expect(run(w, 'guest-gus', road(p.x + 75, p.y - 150, p.x + 75, p.y + 150)).ok).toBe(true);
    expect(run(w, 'cat', road(p.x - 75, p.y - 150, p.x - 75, p.y + 150)).ok).toBe(true);
    const byGus = { x: p.x + 30, y: p.y }, byCat = { x: p.x - 30, y: p.y };
    // Another guest may not touch either; Gus may shape round his own street, not Cat's.
    expect(run(w, 'guest-gil', sculpt('lower', [byGus])).text).toBe(SCULPT_SKIPPED);
    expect(run(w, 'guest-gil', sculpt('lower', [byCat])).text).toBe(SCULPT_SKIPPED);
    expect(run(w, 'guest-gus', sculpt('lower', [byCat])).text).toBe(SCULPT_SKIPPED);
    expect(run(w, 'guest-gus', sculpt('lower', [byGus])).ok).toBe(true);
    // Bob, signed in, may shape round the guest's street, but not round Cat's.
    expect(run(w, 'bob', sculpt('lower', [byGus]))).toMatchObject({ ok: true, text: '' });
    expect(run(w, 'bob', sculpt('lower', [byCat])).text).toBe(SCULPT_SKIPPED);
    // Raising stays off every road, a guest's too: no hill goes under a street.
    expect(run(w, 'bob', sculpt('raise', [{ x: p.x + 75, y: p.y }])).text).toBe('A road is in the way.');
  });

  it('keeps buildings someone else made: no hill, water or digging under them', () => {
    const w = sharedWorld(), p = openLand(w);
    run(w, 'ann', road(p.x, p.y - 150, p.x, p.y + 150));
    expect(run(w, 'ann', { t: 'place', kind: 'park', p: { x: p.x + 30, y: p.y } }).ok).toBe(true);
    const park = [...w.buildings.values()].find((b) => b.owner === 'ann')!;
    const at = { x: park.ox + park.vx * park.d / 2, y: park.oy + park.vy * park.d / 2 };
    for (const mode of ['raise', 'lower', 'flatten', 'smooth'] as const) expect(run(w, 'bob', sculpt(mode, [at], SCULPT.hill.S, 10)).text).toBe(SCULPT_SKIPPED);
    for (const mode of ['fill', 'dig'] as const) expect(run(w, 'bob', sculpt(mode, [at], SCULPT.water.S)).text).toBe(SCULPT_SKIPPED);
    expect(hillStamps()).toHaveLength(0);
  });

  it('takes a stroke back in one undo, unless something has been built there since', () => {
    const w = sharedWorld(), p = openLand(w);
    run(w, 'ann', sculpt('raise', [p, p]));
    const raised = run(w, 'ann', sculpt('raise', [{ x: p.x + 20, y: p.y }, { x: p.x + 40, y: p.y }]));
    expect(hillStamps()).toHaveLength(4);
    expect(raised.ok && raised.undo!()).toBeNull();
    expect(hillStamps()).toHaveLength(2);
    // A hill lowered, a street built where it was: taking the lowering back would put the hill under the street.
    const r = run(w, 'ann', sculpt('lower', [p, p, p, p])), n = hillStamps().length;
    expect(n).toBeGreaterThan(2);
    expect(hillHeight(p.x, p.y)).toBeLessThan(0.6);
    expect(run(w, 'bob', road(p.x - 100, p.y, p.x + 100, p.y)).ok).toBe(true);
    expect(r.ok && r.undo!()).toMatch(/built there since/);
    expect(hillStamps()).toHaveLength(n);
  });

  it('replays the same on every player\'s map: the stamps, in order, rebuild the same ground', () => {
    const w = sharedWorld(), p = openLand(w);
    const sent: HillStamp[] = [];
    const play = (cmd: Command) => { const n = hillStamps().length; expect(run(w, 'ann', cmd).ok).toBe(true); sent.push(...hillStamps().slice(n)); };
    play(sculpt('raise', [p, { x: p.x + 30, y: p.y }, { x: p.x + 60, y: p.y }]));
    play(sculpt('raise', [p, { x: p.x, y: p.y + 30 }], SCULPT.hill.L));
    play(sculpt('flatten', [{ x: p.x + 30, y: p.y + 10 }], SCULPT.hill.S, 4));
    play(sculpt('smooth', [{ x: p.x + 10, y: p.y + 10 }, { x: p.x + 40, y: p.y - 10 }]));
    play(sculpt('lower', [{ x: p.x + 60, y: p.y }]));
    const probe = Array.from({ length: 40 }, (_, k) => ({ x: p.x - 100 + (k % 8) * 30, y: p.y - 100 + Math.floor(k / 8) * 50 }));
    const server = probe.map((q) => hillHeight(q.x, q.y));
    expect(server.some((h) => h > 5)).toBe(true);
    // A player joining (the whole list) and one watching (each stroke's stamps as they come) see the same hills.
    const all = JSON.parse(JSON.stringify(hillStamps())) as HillStamp[];
    setHills([]);
    setHills(all);
    expect(probe.map((q) => hillHeight(q.x, q.y))).toEqual(server);
    setHills([]);
    for (const s of JSON.parse(JSON.stringify(sent)) as HillStamp[]) addHill(s);
    expect(probe.map((q) => hillHeight(q.x, q.y))).toEqual(server);
    // And a world saved and loaded again.
    const saved = JSON.stringify(w.saveState()), again = new World();
    setHills([]);
    again.loadState(JSON.parse(saved));
    expect(probe.map((q) => hillHeight(q.x, q.y))).toEqual(server);
  });

  it('holds each player to so many dabs a minute', () => {
    const b = new DabBudget(), t = 1_000_000;
    expect(b.take('ann', SCULPT.perMinute, t)).toBe(true);
    expect(b.take('ann', 1, t)).toBe(false);
    expect(b.take('bob', 16, t)).toBe(true); // (each player has their own)
    expect(b.take('ann', 16, t + 1_000)).toBe(false);
    expect(b.take('ann', 16, t + 10_000)).toBe(true); // (it fills back up as time goes by)
  });
});

describe('sending a terrain stroke from the shared world', () => {
  type Fake = { tool: string; brush: number; levelTo: number; sculptQueue: unknown; remote: (c: Command) => void; flushSculpt(): void };
  const fake = (sent: Command[]): Fake => {
    const f: Fake = { tool: 'raise', brush: 48, levelTo: 3.14, sculptQueue: null, remote: (c) => sent.push(c), flushSculpt: () => (Tools.prototype as unknown as Fake).flushSculpt.call(f) };
    return f;
  };
  const dab = (f: Fake, p: V2) => (Tools.prototype as unknown as { queueDab(p: V2): void }).queueDab.call(f, p);

  it('sends the dabs together: a moment after the first, or as soon as there are enough', () => {
    vi.useFakeTimers();
    try {
      const sent: Command[] = [], f = fake(sent);
      dab(f, { x: 1.4, y: 2.6 });
      dab(f, { x: 10, y: 2 });
      expect(sent).toHaveLength(0); // (it may yet turn out to be the first of two fingers)
      vi.advanceTimersByTime(500);
      expect(sent).toEqual([{ t: 'sculpt', mode: 'raise', r: 48, pts: [{ x: 1, y: 3 }, { x: 10, y: 2 }] }]);
      for (let k = 0; k < SCULPT.maxPts; k++) dab(f, { x: k, y: 0 });
      expect(sent).toHaveLength(2);
      expect((sent[1] as Extract<Command, { t: 'sculpt' }>).pts).toHaveLength(SCULPT.maxPts);
      // Another brush (or size) starts a command of its own; Flatten carries the height the stroke began at.
      f.tool = 'flatten';
      dab(f, { x: 0, y: 0 });
      f.flushSculpt();
      expect(sent[2]).toEqual({ t: 'sculpt', mode: 'flatten', r: 48, h: 3.1, pts: [{ x: 0, y: 0 }] });
    } finally { vi.useRealTimers(); }
  });
});
