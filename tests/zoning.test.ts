import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { setZone, zoneOf } from '../src/world/zoning';
import { World } from '../src/world/world';

const hour = (w: World, h: number, drivers = 0) => w.growth.hour(h, { drivers, employed: 0, speed: 14, approval: 60, segVolume: new Map() });

describe('frontage zoning', () => {
  it('keeps zones when a road is split by a new junction', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -300, y: 300 }), 'avenue', 0); // clear of the river
    const s = [...w.net.segs.values()][0];
    setZone(s, 1, 'commercial');
    setZone(s, -1, 'res-low');
    w.addRoad(straight({ x: -800, y: 0 }, { x: -800, y: 600 }), 'street', 0); // crosses it
    const parts = [...w.net.segs.values()].filter((x) => x.type === 'avenue');
    expect(parts.length).toBe(2);
    for (const p of parts) { expect(zoneOf(p, 1)).toBe('commercial'); expect(zoneOf(p, -1)).toBe('res-low'); }
  });

  it('builds retail on commercial frontage and offices on office frontage, nothing elsewhere', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -200, y: 300 }), 'stroad', 0);
    w.addRoad(straight({ x: -1300, y: -300 }, { x: -200, y: -300 }), 'avenue', 0);
    w.addRoad(straight({ x: -1400, y: 700 }, { x: -1400, y: -700 }), 'avenue', 0);
    w.addRoad(straight({ x: -1300, y: 0 }, { x: -200, y: 0 }), 'avenue', 0);
    for (const s of w.net.segs.values()) {
      const y = w.net.pointAt(s, 0.5).y;
      setZone(s, 0, s.type === 'stroad' ? 'commercial' : Math.abs(y + 300) < 1 ? 'office' : 'res-med');
    }
    for (let k = 0; k < 400; k++) w.growth.placeHome(); // rowhouses: enough households for shops to follow
    // Plenty of houses (for retail) and plenty of workers (for offices).
    for (let h = 8; h < 8 + 24 * 6; h++) hour(w, h, 4000);
    const kinds = [...w.buildings.values()].map((b) => ({ kind: b.kind, zone: b.access ? zoneOf(w.net.segs.get(b.access.seg)!, b.access.side) : undefined }));
    expect(kinds.some((k) => k.kind === 'office' || k.kind === 'tower')).toBe(true);
    expect(kinds.some((k) => ['strip', 'burger', 'gas', 'shops'].includes(k.kind))).toBe(true);
    for (const k of kinds) {
      if (k.kind === 'office' || k.kind === 'tower') expect(k.zone).toBe('office');
      if (['strip', 'burger', 'gas'].includes(k.kind)) expect(k.zone).toBe('commercial');
      if (k.kind === 'house' || k.kind === 'rowhouse') expect(k.zone).toBe('res-med');
    }
  });
});
