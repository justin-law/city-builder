import { describe, expect, it } from 'vitest';
import { Fleet } from '../src/online/client';
import { packVehicles, unpackVehicles } from '../src/online/protocol';
import { CRAWL, STANDING_PER_TICK, VehicleStream, type StreamPick } from '../src/online/vehicleStream';
import { N_FLEETS } from '../src/sim/fleets';

const VIEW = { x0: -400, x1: 400, y0: -400, y1: 400 }; // (the middle: 200 m each way from the centre)
const MIDDLE = 0, OUT = 300;
const ids = (l: number[][]) => l.flatMap((f) => f.filter((_, i) => i % 5 === 0));
const start = () => { const held = new Map<number, number>(); return { held, s: new VehicleStream(held) }; };
/** One tick: vehicles as [id, x, moved]. */
function tick(s: VehicleStream, t: number, cars: [number, number, number][]): StreamPick {
  s.begin(t, VIEW);
  for (const [id, x, moved] of cars) s.look(id, 0, x, 0, 0, 0, moved);
  return s.finish();
}

describe('the vehicles sent to a player', () => {
  it('sends a car in the middle of the view every tick, and one further out every second tick', () => {
    const { s } = start(), near: number[] = [], far: number[] = [];
    for (let t = 0; t < 40; t++) {
      const m = tick(s, t, [[1, MIDDLE, 1], [2, OUT, 1], [3, OUT, 1]]);
      if (ids(m.moving).includes(1)) near.push(t);
      if (ids(m.far).includes(2)) far.push(t);
    }
    expect(near.length).toBe(40);
    expect(far.length).toBeGreaterThanOrEqual(20);
    expect(far.length).toBeLessThanOrEqual(21);
    for (let k = 1; k < far.length; k++) expect(far[k] - far[k - 1]).toBeLessThanOrEqual(2); // (200 ms, at ten ticks a second)
  });

  it('spreads the cars further out over the ticks, instead of all on one', () => {
    const { s } = start(), cars = Array.from({ length: 100 }, (_, i): [number, number, number] => [i, OUT, 1]);
    tick(s, 0, cars);
    tick(s, 1, cars);
    const a = ids(tick(s, 2, cars).far).length, b = ids(tick(s, 3, cars).far).length;
    expect([a, b]).toEqual([50, 50]);
  });

  it('sends a car at once on its way from the middle outwards, and when it first comes into view', () => {
    const { s } = start();
    expect(ids(tick(s, 0, [[2, MIDDLE, 1]]).moving)).toEqual([2]);
    expect(ids(tick(s, 1, [[2, OUT, 1]]).far)).toEqual([2]); // (the browser would forget one that went missing)
    expect(ids(tick(s, 2, [[8, OUT, 1]]).far)).toEqual([8]);
  });

  it('never lets a car being watched go missing when it stops', () => {
    const { s, held } = start();
    const busy = Array.from({ length: STANDING_PER_TICK * 3 }, (_, i): [number, number, number] => [100 + i, OUT, 0]);
    tick(s, 0, [[2, OUT, 1]]);
    const m = tick(s, 1, [[2, OUT, 0], ...busy]); // (it stops, in a crowd of others waiting for a turn)
    expect(ids(m.standing)).toContain(2);
    expect(held.has(2)).toBe(true);
  });

  it('holds a standing car with one record, and tells of it going', () => {
    const { s, held } = start();
    expect(ids(tick(s, 0, [[5, OUT, 0]]).standing)).toEqual([5]);
    for (let t = 1; t < 5; t++) expect(ids(tick(s, t, [[5, OUT, 0]]).standing)).toEqual([]);
    expect(tick(s, 5, []).gone).toEqual([5]);
    expect(held.size).toBe(0);
  });

  it('limits the standing cars to a message, and all get their turn', () => {
    const { s } = start(), n = STANDING_PER_TICK * 3;
    const cars = Array.from({ length: n }, (_, i): [number, number, number] => [i, OUT, 0]), seen = new Set<number>();
    for (let t = 0; t < 3; t++) {
      const got = ids(tick(s, t, cars).standing);
      expect(got.length).toBe(STANDING_PER_TICK);
      got.forEach((id) => seen.add(id));
    }
    expect(seen.size).toBe(n);
    expect(ids(tick(s, 3, cars).standing)).toEqual([]); // (and they are told once)
  });

  it('refreshes crawling cars in turn, going round, at no more than the limit a message', () => {
    const { s } = start(), n = STANDING_PER_TICK * 2 + 10, slow = CRAWL / 2;
    const crawl = Array.from({ length: n }, (_, i): [number, number, number] => [i, OUT, slow]);
    let t = 0;
    while (ids(tick(s, t++, crawl).standing).length) if (t > 10) break; // (all told)
    const times = new Array<number>(n).fill(0);
    for (let k = 0; k < 30; k++) {
      const got = ids(tick(s, t++, crawl).standing);
      expect(got.length).toBeLessThanOrEqual(STANDING_PER_TICK);
      got.forEach((id) => times[id]++);
    }
    expect(Math.min(...times)).toBeGreaterThanOrEqual(10); // (nobody left behind)
    expect(ids(tick(s, t, crawl).moving)).toEqual([]);
  });

  it('gives a crawling car a last refresh after it stops', () => {
    const { s } = start(), n = STANDING_PER_TICK + 10;
    const cars = (moved: number) => Array.from({ length: n }, (_, i): [number, number, number] => [i, OUT, moved]);
    tick(s, 0, cars(0));
    tick(s, 1, cars(0));
    tick(s, 2, cars(CRAWL / 2)); // (all crawl for a tick: more than can be refreshed in one message)
    expect(ids(tick(s, 3, cars(0)).standing).length).toBe(n - STANDING_PER_TICK); // (then all stop: the ones still out of date)
    expect(ids(tick(s, 4, cars(0)).standing)).toEqual([]);
  });

  it('keeps a crawling car in the middle at the full rate', () => {
    const { s } = start();
    for (let t = 0; t < 4; t++) expect(ids(tick(s, t, [[1, MIDDLE, CRAWL / 2]]).moving)).toEqual([1]);
  });

  it('gives the middle of the view priority at the limit', () => {
    const { s } = start();
    s.begin(0, VIEW, 2);
    s.look(10, 0, OUT, 0, 0, 0, 1);
    s.look(11, 0, OUT, 0, 0, 0, 1);
    s.look(1, 0, MIDDLE, 0, 0, 0, 1);
    s.look(2, 0, MIDDLE, 0, 0, 0, 1);
    const m = s.finish();
    expect(ids(m.moving)).toEqual([1, 2]);
    expect(ids(m.far)).toEqual([]);
  });

  it('packs the cars further out after the rest, so an older page can skip them', () => {
    const buf = packVehicles(false, { x: 0, z: 0 }, [[1, 5, 0, 5, 0]], [[2, 6, 0, 6, 0]], [7], [[3, 8, 0, 8, 0]]);
    const m = unpackVehicles(buf);
    expect(ids(m.moving.map((l) => [...l]))).toEqual([1]);
    expect(ids(m.standing.map((l) => [...l]))).toEqual([2]);
    expect([...m.gone]).toEqual([7]);
    expect(ids(m.far.map((l) => [...l]))).toEqual([3]);
    const none = packVehicles(false, { x: 0, z: 0 }, [], [], []);
    expect(none.byteLength).toBe(12 + N_FLEETS * 4); // (nothing further out: not a byte more)
    expect(unpackVehicles(none).far.every((l) => l.length === 0)).toBe(true);
  });
});

describe("the browser's copy of the cars further out", () => {
  const rec = (...v: [number, number][]) => Float32Array.from(v.flatMap(([id, x]) => [id, x, 0, 0, 0]));
  const none = new Float32Array(0);
  /** Where a slot's car is drawn heading for. */
  const at = (f: Fleet, s = 0) => f.buf[s * 4];

  it('moves a car sent every second tick evenly, a step each tick', () => {
    const f = new Fleet(), path: number[] = [];
    // (a car doing 2 m a tick: the server has it at x = 2t, and says so on even ticks)
    for (let t = 0; t <= 8; t++) {
      if (t % 2 === 0) f.apply(none, none, rec([1, t * 2]));
      else f.apply(none);
      path.push(at(f));
    }
    const steps = path.slice(2).map((x, k) => x - path[k + 1]);
    for (const d of steps) expect(d).toBeCloseTo(2, 5);
  });

  it('keeps it through the tick it is not listed, and lets it go if it is not listed again', () => {
    const f = new Fleet();
    f.apply(none, none, rec([1, 10]));
    f.apply(none);
    expect(f.buf[1]).not.toBe(-500);
    f.apply(none);
    expect(f.buf[1]).toBe(-500);
  });

  it('copes with a car listed on ticks together, while getting on the beat', () => {
    const f = new Fleet();
    f.apply(none, none, rec([1, 0]));
    f.apply(none, none, rec([1, 2]));
    expect(at(f)).toBeCloseTo(1, 5);
    f.apply(none, none, rec([1, 4])); // (the one held back goes out now, the new one waits)
    expect(at(f)).toBeCloseTo(2, 5);
    f.apply(none);
    expect(at(f)).toBeCloseTo(4, 5);
  });

  it('snaps to a far jump, not sliding across the map', () => {
    const f = new Fleet();
    f.apply(none, none, rec([1, 0]));
    f.apply(none, none, rec([1, 500]));
    expect(at(f)).toBe(500);
  });

  it('turns the short way round', () => {
    const f = new Fleet(), turning = (a: number) => Float32Array.of(1, 0, 0, 0, a);
    f.apply(none, none, turning(6.2));
    f.apply(none, none, turning(0.2));
    const mid = f.buf[3];
    expect(Math.abs(mid - 6.2) < 0.3 || Math.abs(mid - (6.2 - Math.PI * 2)) < 0.3 || Math.abs(mid - (6.2 + Math.PI * 2)) < 0.3).toBe(true);
  });

  it('goes straight to where a car is when it comes into the middle or stops', () => {
    const f = new Fleet();
    f.apply(none, none, rec([1, 0]));
    f.apply(none, none, rec([1, 4]));
    f.apply(rec([1, 6]));
    expect(at(f)).toBe(6);
    f.apply(rec([1, 8]));
    expect(at(f)).toBe(8); // (nothing held back to come out late)
    const g = new Fleet();
    g.apply(none, none, rec([1, 0]));
    g.apply(none, none, rec([1, 4]));
    g.apply(none, rec([1, 5]));
    g.apply(none);
    expect(at(g)).toBe(5);
    expect(g.buf[1]).not.toBe(-500);
  });

  it('forgets what it was holding for a car it is told to forget', () => {
    const f = new Fleet();
    f.apply(none, none, rec([1, 0]));
    f.apply(none, none, rec([1, 4]));
    f.clear();
    f.apply(none, none, rec([2, 50])); // (a new car in the same slot)
    f.apply(none);
    expect(at(f)).toBe(50);
  });
});
