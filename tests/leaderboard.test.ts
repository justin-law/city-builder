import { describe, expect, it } from 'vitest';
import { boardList, leaderboard } from '../src/world/leaderboard';
import type { PlaceBook, Town } from '../src/world/placeBook';
import { noFigures } from '../src/world/places';
import type { Pin } from '../src/world/settlements';

const pin = (id: string, size: number, owner = 'p1', extra: Partial<Pin> = {}): Pin => ({ id, name: id.toUpperCase(), lat: 0, lon: 0, size, owner, by: owner, ...extra });

/** A book with only what the board reads: each town's built-up land. */
function bookOf(km2: Record<string, number>): PlaceBook {
  const towns = new Map<string, Town>();
  for (const [id, k] of Object.entries(km2)) towns.set(id, { pin: id, own: noFigures(), fig: { ...noFigures(), km2: k }, parts: [], byWorld: {}, area: 'a', metro: null });
  return { towns, areas: new Map(), loose: new Map(), hoods: new Map() };
}

describe('leaderboard', () => {
  it('ranks towns by people and by built-up land, separately', () => {
    const b = leaderboard([pin('a', 500), pin('b', 900), pin('c', 100)], bookOf({ a: 3.2, b: 1.1, c: 4.567 }), 'p1');
    expect(b.towns).toBe(3);
    const at = (id: string) => b.rows.find((r) => r.id === id)!;
    expect([at('b').rp, at('a').rp, at('c').rp]).toEqual([1, 2, 3]);
    expect([at('c').rk, at('a').rk, at('b').rk]).toEqual([1, 2, 3]);
    expect(at('c').km2).toBe(4.57);
    expect(boardList(b.rows, 'people').top.map((r) => r.id)).toEqual(['b', 'a', 'c']);
    expect(boardList(b.rows, 'km2').top.map((r) => r.id)).toEqual(['c', 'a', 'b']);
  });

  it('leaves out neighbourhoods and places with nothing yet, and marks the player\'s own', () => {
    const b = leaderboard([pin('a', 500, 'me'), pin('hood', 300, 'p2', { of: 'a' }), pin('empty', 0, 'p2'), pin('fields', 0, 'p2')], bookOf({ a: 2, fields: 0.5 }), 'me');
    expect(b.rows.map((r) => r.id).sort()).toEqual(['a', 'fields']);
    expect(b.rows.find((r) => r.id === 'a')!.mine).toBe(true);
    expect(b.rows.find((r) => r.id === 'fields')!.mine).toBe(false);
  });

  it('breaks a tie by the other measure, then by name', () => {
    const b = leaderboard([pin('z', 100), pin('y', 100), pin('x', 100)], bookOf({ z: 2, y: 1, x: 1 }), 'p1');
    expect(boardList(b.rows, 'people').top.map((r) => r.id)).toEqual(['z', 'x', 'y']);
  });

  it('sends the top few by each measure, and the player\'s own after them wherever they are', () => {
    const pins = [pin('big', 1000), pin('wide', 10), pin('mid', 500), pin('mine', 5, 'me'), pin('tiny', 1)];
    const b = leaderboard(pins, bookOf({ big: 1, wide: 9, mid: 0.5, mine: 0.1, tiny: 0.05 }), 'me', 2);
    expect(b.towns).toBe(5);
    // (big and mid are the top 2 by people, wide and big by land; tiny is neither and not the player's)
    expect(b.rows.map((r) => r.id).sort()).toEqual(['big', 'mid', 'mine', 'wide']);
    const people = boardList(b.rows, 'people', 2);
    expect(people.top.map((r) => r.id)).toEqual(['big', 'mid']);
    expect(people.mine.map((r) => [r.id, r.rp])).toEqual([['mine', 4]]);
    expect(boardList(b.rows, 'km2', 2).top.map((r) => r.id)).toEqual(['wide', 'big']);
  });
});
