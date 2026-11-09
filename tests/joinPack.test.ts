import { describe, expect, it } from 'vitest';
import { unpacked } from '../src/online/client';
import type { FromServer } from '../src/online/protocol';
import { KINDS, planBuildingFacing, type Building, type BuildingKind } from '../src/world/buildings';
import { packLot, Palette } from '../src/world/savePack';

/** Buildings of every kind at odd angles, as a real city has them: long fractions and all. */
function everyKind(): Building[] {
  const out: Building[] = [];
  for (const kind of Object.keys(KINDS) as BuildingKind[]) for (const seed of [1, 77, 4242]) {
    const a = seed * 0.37, front = { x: 1234.56789 + seed, y: -9876.54321 - seed }, o = { x: Math.cos(a), y: Math.sin(a) };
    const b = planBuildingFacing(kind, front, o, { seg: 7, t: 0.123456789, side: 1, x: front.x - 3.3333, y: front.y + 1.1111 }, seed);
    b.id = out.length + 1;
    out.push(b);
  }
  return out;
}

/** A world message as the city sends it to a browser that takes its buildings packed (worldHost.ts sendWorld), through JSON. */
function sent(add: Building[]): FromServer {
  const palette = new Palette();
  const m = { type: 'world', full: true, netVersion: 1, add: [], lots: add.map((b) => packLot(b, palette)), palette: palette.list, remove: [], routes: [] };
  return JSON.parse(JSON.stringify(m)) as FromServer;
}

describe('a world sent with its buildings packed', () => {
  it('comes out of the browser end with every building, its blocks and parking to the centimetre', () => {
    const all = everyKind(), m = unpacked(sent(all));
    if (m.type !== 'world') throw new Error('not a world');
    expect('lots' in m).toBe(false);
    expect(m.add.map((b) => b.id)).toEqual(all.map((b) => b.id));
    m.add.forEach((b, i) => {
      const a = all[i];
      expect(b.kind).toBe(a.kind);
      for (const f of ['ox', 'oy', 'w', 'd'] as const) expect(Math.abs(b[f] - a[f])).toBeLessThanOrEqual(0.0051);
      expect(b.blocks.length).toBe(a.blocks.length);
      b.blocks.forEach((k, j) => { expect(Math.abs(k.h - a.blocks[j].h)).toBeLessThanOrEqual(0.0051); expect(k.color).toBe(a.blocks[j].color); });
      expect(b.spaces.length).toBe(a.spaces.length);
      expect(b.paved.length).toBe(a.paved.length);
      expect(b.access?.seg).toBe(a.access?.seg);
      expect(Object.keys(b).sort()).toEqual(Object.keys(a).sort());
    });
  });

  it('is a good deal smaller than the buildings whole', () => {
    const all = everyKind();
    const whole = JSON.stringify({ type: 'world', add: all }).length, packed = JSON.stringify(sent(all)).length;
    expect(packed).toBeLessThan(whole * 0.5);
  });

  it('leaves any other message, and a world sent whole, as it was', () => {
    const tick = { type: 'news', text: 'Hello' } as FromServer;
    expect(unpacked(tick)).toBe(tick);
    const whole = { type: 'world', full: true, netVersion: 1, add: everyKind().slice(0, 2), remove: [], routes: [] } as FromServer;
    expect(unpacked(whole)).toBe(whole);
  });
});
