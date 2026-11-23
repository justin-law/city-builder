import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingChunk } from '../src/render/buildingMesh';
import { planBuilding, type Building, type BuildingKind } from '../src/world/buildings';
import { forceRegion, REGIONS, styleKey } from '../src/world/regions';
import { World } from '../src/world/world';

/** An avenue out past the inner ring; buildings spread along it (some styles depend on where a lot is). */
function avenue() {
  const w = new World();
  w.addRoad(straight({ x: -4800, y: 0 }, { x: -3000, y: 0 }), 'avenue', 0);
  w.commit();
  return { w, seg: [...w.net.segs.values()][0] };
}
const many = (kind: BuildingKind, n = 80) => { const { w, seg } = avenue(); return Array.from({ length: n }, (_, k) => planBuilding(w.net, kind, seg, 0.05 + (k % 90) / 100, 1, k * 31 + 7)); };
const tris = (b: Building) => buildingChunk(b).P.length / 9;
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const KINDS: BuildingKind[] = ['shops', 'smalloffice', 'office', 'tower', 'warehouse', 'factory'];
const AMERICA = new Set(['northAmerica', 'usNortheast', 'sunBelt']);

describe('shops and jobs in every region (the variety check, 22 November)', () => {
  afterEach(() => { forceRegion(null); });

  it('outside North America every region builds its own shops, practices, offices, towers, sheds and works; North America the shared ones', () => {
    for (const r of REGIONS) {
      forceRegion(r.key);
      for (const kind of KINDS) {
        const styles = new Set(many(kind, 30).map((b) => styleKey(b) ?? '-'));
        if (AMERICA.has(r.key)) expect([...styles], `${r.key} ${kind}`).toEqual(['-']);
        else expect([...styles].every((s) => s !== '-'), `${r.key} ${kind}`).toBe(true);
      }
    }
  });

  it('a hawker centre in Southeast Asia, a souk in the Middle East, pencil offices in Japan and Korea', () => {
    forceRegion('southeastAsia');
    const hawkers = many('shops').filter((b) => styleKey(b) === 'hawkerCentre');
    expect(hawkers.length).toBeGreaterThan(8);
    for (const b of hawkers) expect(b.blocks.some((k) => k.roof === 'hip' && (k.y0 ?? 0) > 4)).toBe(true); // (its roof on posts)
    forceRegion('mena');
    const souks = many('shops').filter((b) => styleKey(b) === 'souk');
    expect(souks.length).toBeGreaterThan(8);
    for (const b of souks) expect(b.blocks.some((k) => k.roof === 'gable' && k.ridge === 'v')).toBe(true); // (the lane's roof)
    forceRegion('japanKorea');
    const pencils = many('smalloffice').filter((b) => styleKey(b) === 'pencilOffices');
    expect(pencils.length).toBeGreaterThan(8);
    for (const b of pencils) expect(b.blocks.filter((k) => !k.plain && k.h >= 9).length).toBeGreaterThanOrEqual(3);
  });

  it('sheds are roofed as the region roofs them: pitched, in spans, or flat', () => {
    forceRegion('southeastAsia');
    const sheds = many('warehouse');
    expect(sheds.some((b) => b.blocks.filter((k) => k.roof === 'gable' && k.d > 10).length >= 2)).toBe(true); // (spans)
    expect(sheds.some((b) => b.blocks.some((k) => k.roof === 'gable' && k.d > 40))).toBe(true); // (one pitch)
  });

  it('each costs about what the shared one does: within a fifth', () => {
    forceRegion(null);
    const shared = Object.fromEntries(KINDS.map((k) => [k, mean(many(k).map(tris))]));
    for (const r of REGIONS) {
      if (AMERICA.has(r.key)) continue;
      forceRegion(r.key);
      for (const kind of KINDS) expect(mean(many(kind).map(tris)), `${r.key} ${kind}`).toBeLessThan(shared[kind] * 1.2);
    }
  });

  it('signs carry regional names, not the American ones; North America keeps its own (the real-places audit, 23 November)', () => {
    const american = /PARADIGM|SYNERGY|LEVERAGE|SHALE|GULP GAS|MEGAMART|COSTLO|CUBICLE/i;
    for (const r of REGIONS) {
      forceRegion(r.key);
      const signs = (['office', 'gas', 'megamart', 'warehouse', 'shops'] as BuildingKind[]).flatMap((k) => many(k, 20)).flatMap((b) => (b.sign ? [b.sign.text] : []));
      expect(signs.length, r.key).toBeGreaterThan(20);
      if (AMERICA.has(r.key)) expect(signs.some((t) => american.test(t)), r.key).toBe(true);
      else expect(signs.filter((t) => american.test(t)), r.key).toEqual([]);
    }
  });

  it('offices outside North America are as often built to the street as set back behind a car park', () => {
    for (const r of ['japanKorea', 'westernEurope', 'mena', 'oceania'] as const) {
      forceRegion(r);
      const offices = many('office'), street = offices.filter((b) => styleKey(b) === 'streetOffice');
      expect(street.length / offices.length, r).toBeGreaterThan(0.3);
      for (const b of street) expect(Math.min(...b.blocks.filter((k) => !k.plain && k.h > 3).map((k) => k.v - k.d / 2)), r).toBeLessThan(3); // (its front at the pavement)
    }
    forceRegion('nordic');
    for (const b of many('office').concat(many('tower'))) expect(b.blocks.some((k) => !k.plain && k.color === '#a8352c'), 'no Falu red offices').toBe(false);
  });

  it('the audit fixes hold: no bay over a British door, a link house porch on posts', () => {
    forceRegion('britishIsles');
    for (const b of many('rowhouse')) for (const bay of b.blocks.filter((k) => k.y0 === 0.05)) {
      expect(b.blocks.some((d) => d.plain && d.h === 2.1 && Math.abs(d.u - bay.u) < (bay.w + d.w) / 2)).toBe(false);
    }
    forceRegion('southeastAsia');
    for (const b of many('house').filter((x) => styleKey(x) === 'linkHouse')) expect(b.blocks.filter((k) => k.plain && k.w === 0.3 && k.h === 2.8).length).toBe(2);
  });
});
