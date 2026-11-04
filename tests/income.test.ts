import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { bandColor, BAND_COLORS, fieldLegend, incomeCells, isFieldView } from '../src/ui/insight';
import { MAP_VIEWS } from '../src/ui/towns';
import { World } from '../src/world/world';

describe('the Income view', () => {
  it('colours each patch where people live by its households’ bands, with a legend of shares', () => {
    expect(MAP_VIEWS.some((v) => v.id === 'income')).toBe(true);
    expect(isFieldView('income')).toBe(true);
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -700, y: 300 }), 'street', 0);
    w.commit();
    for (const s of w.net.segs.values()) w.subdivide(s);
    const homes = [...w.buildings.values()].filter((b) => b.households > 0);
    expect(homes.length).toBeGreaterThan(20);
    homes.forEach((b, k) => { b.wealth = (k % 4 === 0 ? 2 : k % 4 === 1 ? 0 : 1) as 0 | 1 | 2; });
    const cells = incomeCells(w);
    let total = 0;
    for (const n of cells.values()) total += n[0] + n[1] + n[2];
    expect(total).toBe(homes.reduce((m, b) => m + b.households, 0)); // every household in some patch, once
    const legend = fieldLegend(w, 'income');
    expect(legend.rows.map((r) => r.label)).toEqual(['High income', 'Middle income', 'Low income']);
    expect(legend.rows.map((r) => r.color)).toEqual([BAND_COLORS[2], BAND_COLORS[1], BAND_COLORS[0]]);
    const pct = legend.rows.map((r) => Number(/^(\d+)%/.exec(r.figure)![1]));
    expect(pct.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(99); // (shares add up, give or take rounding)
    expect(pct[1]).toBeGreaterThan(pct[0]); // half the homes are middle income, a quarter high
    // The scale runs from low (orange) through middle (pale) to high (deep blue), and the key draws it.
    expect(legend.scale!.ticks).toEqual(['Low', 'Middle', 'High']);
    for (const c of BAND_COLORS) expect(legend.scale!.css).toContain(c);
    expect(`#${bandColor(0).getHexString()}`).toBe(BAND_COLORS[0]);
    expect(`#${bandColor(1).getHexString()}`).toBe(BAND_COLORS[1]);
    expect(`#${bandColor(2).getHexString()}`).toBe(BAND_COLORS[2]);
  });
});
