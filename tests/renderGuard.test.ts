import { describe, expect, it, vi } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingParts, buildSigns } from '../src/render/buildingMesh';
import { resetWarnings } from '../src/render/renderGuard';
import { planBuilding, type Building } from '../src/world/buildings';
import { dropHollowBuildings, fromSave, toSave } from '../src/world/save';
import { World } from '../src/world/world';

/**
 * One bad building must never freeze the view (Easthollow, 23 November: a police station with no walls threw in buildSigns every time
 * the buildings were redrawn, the frame loop stopped, and the map stood still until the page was reloaded).
 */
function street(): World {
  const w = new World();
  w.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'street', 0);
  w.commit();
  return w;
}
/** A building whose layout throws when anything reads it. */
function broken(b: Building): Building {
  return new Proxy(b, { get: (t, k) => { if (k === 'blocks') throw new Error('a broken building'); return (t as never)[k]; } });
}

describe('one bad building', () => {
  it("doesn't stop the rest of its chunk drawing", () => {
    resetWarnings();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const w = street(), seg = [...w.net.segs.values()][0];
    const good = planBuilding(w.net, 'shops', seg, 0.5, 1, 3), bad = broken({ ...planBuilding(w.net, 'shops', seg, 0.52, 1, 4), id: good.id + 1 });
    const alone = [...buildingParts([good]).values()].map((p) => p.build()[0].getAttribute('position').count).reduce((a, n) => a + n, 0);
    const parts = [...buildingParts([good, bad]).values()];
    let drawn = 0;
    expect(() => { for (const p of parts) drawn += p.build()[0].getAttribute('position').count; }).not.toThrow();
    expect(drawn).toBe(alone); // (the good one whole, the bad one left out)
    expect(() => { for (const p of parts) p.lod!(2); }).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("doesn't stop the signs", () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const w = street(), seg = [...w.net.segs.values()][0];
    const sign = { text: 'COUNTY SHERIFF', bg: '#1f3f7a', fg: '#ffffff' };
    const hollow = { ...planBuilding(w.net, 'police', seg, 0.3, 1, 5), blocks: [], sign } as Building;
    const bad = broken({ ...planBuilding(w.net, 'police', seg, 0.6, 1, 6), sign });
    expect(() => buildSigns([hollow, bad])).not.toThrow();
    warn.mockRestore();
  });

  it('with no walls is dropped when a city is loaded (single player and the online server both load through fromSave)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const w = street(), seg = [...w.net.segs.values()][0];
    for (const [t, s] of [[0.2, 1], [0.5, 2], [0.8, 3]] as const) w.place(planBuilding(w.net, 'shops', seg, t, 1, s));
    const ids = [...w.buildings.keys()];
    w.buildings.get(ids[1])!.blocks = [];
    const d = JSON.parse(JSON.stringify(toSave(w, 'sandbox', 0)));
    const again = new World();
    fromSave(d, again);
    expect([...again.buildings.keys()].sort()).toEqual([ids[0], ids[2]].sort());
    expect(dropHollowBuildings(again)).toEqual([]); // (a sound city loses nothing)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Dropped 1 building'));
    warn.mockRestore();
  });
});
