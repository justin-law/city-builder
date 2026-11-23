import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { fromSave, SAVE_VERSION, toSave, type SaveData } from '../src/world/save';
import { TIERS } from '../src/world/goals';
import { World } from '../src/world/world';
import { setZone, zoneAllows, zoneOf, ZONE_ORDER, type ZoneId } from '../src/world/zoning';

const SHOPS = ['storefront', 'shops', 'burger', 'gas', 'strip', 'megamart'] as const;

describe('commercial zoning by density', () => {
  it('each density allows its own models: corner shops low, shops and offices medium, only high-rises downtown', () => {
    expect(ZONE_ORDER.filter((z) => z.startsWith('com-'))).toEqual(['com-low', 'com-med', 'com-high', 'com-tower']);
    const KINDS_ = ['storefront', 'shops', 'burger', 'gas', 'strip', 'megamart', 'smalloffice', 'office', 'tower'] as const;
    const allowed = (z: ZoneId) => KINDS_.flatMap((k) => (['small', 'medium', 'large'] as const).filter((s) => zoneAllows(z, k, s)).map((s) => `${k}:${s}`));
    expect(allowed('com-low')).toEqual(['storefront:small', 'storefront:medium', 'shops:small', 'burger:small', 'burger:medium', 'gas:small', 'gas:medium', 'smalloffice:small']);
    expect(allowed('com-med')).toEqual(['storefront:large', 'shops:medium', 'shops:large', 'burger:large', 'gas:large', 'strip:small', 'strip:medium', 'strip:large', 'megamart:small', 'megamart:medium', 'megamart:large', 'smalloffice:medium', 'smalloffice:large', 'office:small', 'office:medium', 'tower:small']);
    expect(allowed('com-high')).toEqual(['tower:medium', 'tower:large']);
    // (the office park, the large model a campus of low blocks behind a car park, stays on office land, and off downtown)
    for (const s of ['small', 'medium', 'large', undefined] as const) expect(zoneAllows('com-high', 'office', s)).toBe(false);
    expect(zoneAllows('com-tower', 'office')).toBe(false);
    expect((['small', 'medium', 'large'] as const).every((s) => zoneAllows('office', 'office', s))).toBe(true);
    // Every standard building still goes where it always went, bar the house (low density) on medium-density residential.
    expect(zoneAllows('com-high', 'tower', 'medium') && zoneAllows('com-low', 'shops', 'small') && zoneAllows('res-high', 'apartments', 'medium')).toBe(true);
    expect(zoneAllows('res-med', 'house')).toBe(false);
    expect(zoneAllows('res-med', 'apartments', 'small')).toBe(true);
  });

  it('developers build the right kinds on each, and the CBD grows from the commercial meter', () => {
    const w = new World();
    // Three avenues, one zoned for each density, and streets of houses with no shops: the city wants commerce.
    const zones: ZoneId[] = ['com-low', 'com-med', 'com-high'];
    zones.forEach((_, k) => w.addRoad(straight({ x: -1400, y: k * 200 }, { x: -800, y: k * 200 }), 'avenue', 0));
    for (const y of [-600, -450, -300]) w.addRoad(straight({ x: -1400, y }, { x: -800, y }), 'street', 0);
    w.commit();
    for (const s of w.net.segs.values()) {
      const y = w.net.pointAt(s, 0.5).y;
      if (s.type === 'street') w.subdivide(s);
      else setZone(s, 0, zones[Math.round(y / 200)]);
    }
    w.commit();
    const inp = { drivers: 3000, employed: 1500, approval: 60, segVolume: new Map<number, number>() };
    for (let h = 8; h < 8 + 24 * 2; h++) { w.growth.hour(h % 24, inp); w.commit(); }
    const on = (z: ZoneId) => [...w.buildings.values()].filter((b) => b.access && zoneOf(w.net.segs.get(b.access.seg)!, b.access.side) === z && b.households === 0);
    for (const z of zones) for (const b of on(z)) expect(zoneAllows(z, b.kind), `${b.kind} on ${z}`).toBe(true);
    expect(on('com-low').some((b) => (SHOPS as readonly string[]).includes(b.kind))).toBe(true);
    expect(on('com-med').length).toBeGreaterThan(0);
    expect(on('com-high').length).toBeGreaterThan(0);
    expect(on('com-high').map((b) => b.kind)).toEqual(on('com-high').map(() => 'tower')); // (no office park downtown)
  });

  it('an office park that downtown grew before stays standing, in a save and as the city grows round it', () => {
    const w = new World();
    w.addRoad(straight({ x: -1400, y: 0 }, { x: -800, y: 0 }), 'avenue', 0);
    w.commit();
    for (const s of w.net.segs.values()) setZone(s, 0, 'office');
    const park = w.growth.placeCommercial('office', undefined, 500, 1, 'office')!;
    expect(park).toBeTruthy();
    w.commit();
    for (const s of w.net.segs.values()) setZone(s, 0, 'com-high'); // (as downtown land holds them today)
    w.commit();
    const again = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'sandbox', 0))) as SaveData, again);
    const inp = { drivers: 3000, employed: 1500, approval: 60, segVolume: new Map<number, number>() };
    for (let h = 8; h < 8 + 24; h++) { again.growth.hour(h % 24, inp); again.commit(); }
    expect([...again.buildings.values()].some((b) => b.kind === 'office')).toBe(true);
    expect(again.growth.misfit([...again.buildings.values()].find((b) => b.kind === 'office')!)).toBeNull();
  });

  it('the CBD opens at Town (solo and online); low and medium commercial from the start', () => {
    const w = new World();
    buildRegion(w);
    const run = (cmd: Command) => { w.plots!.as('ann'); const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
    run({ t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
    run({ t: 'road', c: straight({ x: -3980, y: 150 }, { x: -3520, y: 150 }), type: 'street', level: 0, bridge: 'auto' });
    const zone = (z: ZoneId, x: number) => run({ t: 'zone', p: { x, y: 162 }, zone: z });
    expect(zone('com-low', -3900).ok).toBe(true);
    expect(zone('com-med', -3800).ok).toBe(true);
    expect(zone('com-high', -3700)).toMatchObject({ ok: false, text: expect.stringMatching(/Town/) });
    w.goals.setTier('ann', TIERS.findIndex((t) => t.name === 'Town'));
    expect(zone('com-high', -3700).ok).toBe(true);
  });

  it('old saves: frontage zoned commercial becomes medium-density commercial', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -700, y: 300 }), 'stroad', 0);
    w.commit();
    for (const s of w.net.segs.values()) setZone(s, 0, 'com-med');
    const d = JSON.parse(JSON.stringify(toSave(w, 'sandbox', 0))) as SaveData;
    d.version = 7;
    for (const s of d.net.segs) s.zones = { l: 'commercial', r: 'commercial' }; // (as version 7 saved it)
    const again = new World();
    fromSave(d, again);
    expect(d.version).toBe(SAVE_VERSION);
    for (const s of again.net.segs.values()) expect([zoneOf(s, 1), zoneOf(s, -1)]).toEqual(['com-med', 'com-med']);
  });
});
