import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { buildingParts } from '../src/render/buildingMesh';
import { KINDS, planBuilding, type BuildingKind } from '../src/world/buildings';
import { World } from '../src/world/world';
import { setZone, zoneOf } from '../src/world/zoning';

describe('small shops and small offices', () => {
  it('come in several forms, each a sound lot: inside its bounds, with jobs, parking and a mesh', () => {
    const net = new RoadNetwork();
    net.addRoad(straight({ x: 0, y: 0 }, { x: 400, y: 0 }), 'street', 0);
    const seg = [...net.segs.values()][0];
    for (const [kind, forms] of [['shops', 5], ['smalloffice', 4]] as [BuildingKind, number][]) {
      const seen = new Set<string>();
      for (let seed = 0; seed < 60; seed++) {
        const b = planBuilding(net, kind, seg, 0.5, 1, seed);
        // A signature of the form: how many tall blocks, and whether it has a sign.
        seen.add(`${b.blocks.filter((k) => k.h >= 3 && (k.y0 ?? 0) === 0 && k.w > 5).length}:${b.sign ? 's' : ''}:${b.jobs}`);
        expect(b.jobs).toBeGreaterThan(5);
        expect(b.spaces.length).toBeGreaterThanOrEqual(6);
        for (const k of b.blocks) {
          expect(Math.abs(k.u) + k.w / 2).toBeLessThanOrEqual(b.w / 2 + 0.5);
          expect(k.v - k.d / 2).toBeGreaterThanOrEqual(-0.1);
          expect(k.v + k.d / 2).toBeLessThanOrEqual(b.d + 0.1);
        }
        const [geo] = [...buildingParts([b]).values()][0].build();
        expect(geo.getAttribute('position').count).toBeGreaterThan(100);
      }
      expect(seen.size).toBeGreaterThanOrEqual(forms);
    }
    expect(KINDS.smalloffice.w).toBeLessThanOrEqual(KINDS.shops.w); // both fit a street lot
  });

  it('small offices open on office-zoned streets when there are more workers than jobs', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -700, y: 300 }), 'street', 0); // clear of the river
    w.addRoad(straight({ x: -1300, y: 0 }, { x: -700, y: 0 }), 'street', 0);
    for (const s of w.net.segs.values()) setZone(s, 0, w.net.pointAt(s, 0.5).y > 100 ? 'office' : 'res-med');
    for (let k = 0; k < 60; k++) w.growth.placeHome();
    for (let h = 8; h < 8 + 24 * 3; h++) w.growth.hour(h, { drivers: 900, employed: 0, approval: 60, segVolume: new Map() });
    // Employers open (small offices, or an office park: which comes first is down to the draw)...
    expect([...w.buildings.values()].some((b) => b.kind === 'smalloffice' || b.kind === 'office')).toBe(true);
    // ...and small offices go on office-zoned streets, not on the homes' street.
    const small = w.growth.placeCommercial('smalloffice');
    expect(small?.kind).toBe('smalloffice');
    // Every employer is on office-zoned frontage (office parks may open on a street too now).
    for (const b of w.buildings.values()) if (b.kind === 'smalloffice' || b.kind === 'office') expect(zoneOf(w.net.segs.get(b.access!.seg)!, b.access!.side)).toBe('office');
  });
});
