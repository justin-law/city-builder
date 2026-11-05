import { describe, expect, it } from 'vitest';
import { straight, tangent, type V2 } from '../src/net/geometry';
import { checkMovements } from '../src/net/movements';
import type { Command } from '../src/online/commands';
import { findJunctions, junctionOn, JUNCTION_STYLES, type JunctionKind, type JunctionStyle } from '../src/online/junctions';
import { applyShared } from '../src/online/shared';
import type { PlannedRamp } from '../src/world/interchange';
import { World } from '../src/world/world';

/** The junction sheet's loop layouts: One loop, Partial cloverleaf, Cloverleaf and Trumpet, each with its loops. */
const P = (x: number, y: number): V2 => ({ x, y });
const run = (w: World, cmd: Command, who = 'ann') => { const r = applyShared(w, cmd, who, 1000); if (r.ok) w.commit(); return r; };
const hwy = (pts: V2[], level: number): Command => ({ t: 'road', c: straight(pts[0], pts[1]), then: pts.slice(2).map((p, k) => straight(pts[k + 1], p)), type: 'highway', level, bridge: 'auto', ramps: 'bridge' });
const EW = [P(-1200, 0), P(-800, 0), P(-400, 0), P(0, 0), P(400, 0), P(800, 0), P(1200, 0)];
const NS = EW.map((p) => P(p.y, p.x));

/** How far round a ramp turns, in degrees (a loop: well over 180). */
function turning(r: PlannedRamp): number {
  let total = 0, prev: V2 | null = null;
  for (const pc of r.pieces) for (let i = 0; i <= 24; i++) {
    const d = tangent(pc.c, i / 24);
    if (prev) total += Math.atan2(prev.x * d.y - prev.y * d.x, prev.x * d.x + prev.y * d.y);
    prev = d;
  }
  return Math.abs((total * 180) / Math.PI);
}
const loopsIn = (rs: PlannedRamp[]) => rs.filter((r) => turning(r) > 180).length;

function crossing(kind: 'highway' | 'road'): World {
  const w = new World();
  if (kind === 'road') { const ys = [-900, -500, -100, 300, 700, 900]; expect(run(w, { t: 'road', c: straight(P(0, ys[0]), P(0, ys[1])), then: ys.slice(2).map((y, k) => straight(P(0, ys[k + 1]), P(0, y))), type: 'avenue', level: 0, bridge: 'auto' }).ok).toBe(true); }
  else expect(run(w, hwy(NS, 0)).ok).toBe(true);
  expect(run(w, hwy(EW, 1)).ok).toBe(true);
  return w;
}
function tee(): World {
  const w = new World();
  expect(run(w, hwy(EW, 1)).ok).toBe(true);
  expect(run(w, hwy([P(0, -1100), P(0, -700), P(0, -300)], 1)).ok).toBe(true);
  return w;
}
const junction = (w: World, kind: JunctionKind) => { const j = findJunctions(w.net).find((x) => x.kind === kind); expect(j).toBeTruthy(); return j!; };

describe('the junction sheet\'s loop layouts', () => {
  it('offers them', () => {
    expect(JUNCTION_STYLES.road).toEqual(['bridge', 'diamond', 'roundabout', 'parclo', 'cloverleaf']);
    expect(JUNCTION_STYLES.highway).toEqual(['bridge', 'flyovers', 'oneloop', 'parclo', 'cloverleaf']);
    expect(JUNCTION_STYLES.tee).toEqual(['flyovers', 'trumpet']);
  });

  const cases: [kind: 'highway' | 'road', style: JunctionStyle, loops: number][] = [
    ['highway', 'flyovers', 0], ['highway', 'oneloop', 1], ['highway', 'parclo', 2], ['highway', 'cloverleaf', 4],
    ['road', 'diamond', 0], ['road', 'parclo', 2], ['road', 'cloverleaf', 4],
  ];
  for (const [kind, style, n] of cases) {
    it(`${style} where a highway crosses ${kind === 'road' ? 'an avenue' : 'another'}: ${n} loop${n === 1 ? '' : 's'}, and every way through can be driven`, () => {
      const w = crossing(kind), j = junction(w, kind);
      const jp = junctionOn(crossing(kind), w, j, style, 'ann');
      expect(typeof jp === 'string' ? jp : '').toBe('');
      if (typeof jp === 'string') return;
      expect(loopsIn(jp.plan!.ramps)).toBe(n);
      const r = run(w, { t: 'junction', p: j.at, style });
      expect(r.ok, r.text).toBe(true);
      if (kind === 'highway') expect(checkMovements(w.net.snapshot(), P(0, 0), 700).missing).toEqual([]);
    });
  }

  it('Trumpet at a T: a loop, every turn drivable; an older client\'s Loops is the same', () => {
    for (const style of ['trumpet', 'loops'] as const) {
      const w = tee(), j = junction(w, 'tee');
      const jp = junctionOn(tee(), w, j, style, 'ann');
      if (typeof jp === 'string') throw new Error(jp);
      expect(loopsIn(jp.plan!.ramps)).toBe(1);
      const r = run(w, { t: 'junction', p: j.at, style });
      expect(r.ok, r.text).toBe(true);
      expect(r.text).toMatch(/^Trumpet built/);
      expect(checkMovements(w.net.snapshot(), P(0, 0), 700).missing).toEqual([]);
    }
  });

  it('an older client\'s Loops between two highways is a cloverleaf', () => {
    const w = crossing('highway'), j = junction(w, 'highway');
    const r = run(w, { t: 'junction', p: j.at, style: 'loops' });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/^Cloverleaf built/);
  });

  it('at a 60° crossing: every highway layout fits; loops on a road that would cut across it are refused, not built', () => {
    const a = (60 * Math.PI) / 180, skew = [-1197, -798, -399, 0, 399, 798, 1197].map((d) => P(Math.cos(a) * d, Math.sin(a) * d));
    for (const style of ['flyovers', 'oneloop', 'parclo', 'cloverleaf'] as const) {
      const w = new World();
      run(w, hwy(skew, 0)); run(w, hwy(EW, 1));
      const r = run(w, { t: 'junction', p: junction(w, 'highway').at, style });
      expect(r.ok, r.text).toBe(true);
      expect(checkMovements(w.net.snapshot(), P(0, 0), 700).missing).toEqual([]);
    }
    const w = new World();
    run(w, { t: 'road', c: straight(skew[0], skew[1]), then: skew.slice(2).map((p, k) => straight(skew[k + 1], p)), type: 'avenue', level: 0, bridge: 'auto' });
    run(w, hwy(EW, 1));
    const r = run(w, { t: 'junction', p: junction(w, 'road').at, style: 'cloverleaf' });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/would cut across an avenue/);
  });
});
