import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingChunk } from '../src/render/buildingMesh';
import { planBuilding, type Building, type BuildingKind } from '../src/world/buildings';
import { buildPacked, frontRuns, packs, packSite } from '../src/world/packing';
import { forceRegion, HOUSE_LOTS, keepsGlobal, REGIONS, styleById, styleKey, type RegionKey } from '../src/world/regions';
import { World } from '../src/world/world';
import { heightOf } from '../src/world/sizes';
import { drawLotGround, groundPatches, materialOf, setDryness, yardEarth } from '../src/render/lotGround';
import { MeshBuilder } from '../src/render/meshBuilder';
import { interiorVote } from '../src/render/urban';
import { Streetlights } from '../src/render/streetlights';
import type { InstancedMesh } from 'three';
import { DUST_EARTH, RED_EARTH, SAND_EARTH } from '../src/world/layouts/regional';
import { bareColour } from '../src/world/climate';

/**
 * The real-places check (20 November): the fixes. Outside North America only the region's own styles; where houses fill their plots
 * (Japan, Latin America, MENA, Africa, South and East and Southeast Asia) they are packed wall to wall, their yards paved or bare.
 */
function street() {
  const w = new World();
  w.addRoad(straight({ x: -1500, y: 0 }, { x: -1300, y: 0 }), 'street', 0);
  w.addRoad(straight({ x: -1500, y: -100 }, { x: -1500, y: 100 }), 'street', 0);
  w.addRoad(straight({ x: -1300, y: -100 }, { x: -1300, y: 100 }), 'street', 0);
  w.commit();
  const seg = [...w.net.segs.values()].find((s) => Math.abs(w.net.pointAt(s, 0.5).y) < 1 && Math.abs(w.net.pointAt(s, 0.5).x + 1400) < 1)!;
  return { w, seg };
}
/** A side of the street filled with houses, lot after lot, as growth packs them. */
function packedRow(): Building[] {
  const { w, seg } = street(), all: Building[] = [];
  for (let k = 0; k < 40; k++) {
    const p = packSite(w.net, 'house', seg, 0.5, 1, all);
    if (!p) break;
    const b = buildPacked(w.net, p, all, 100 + k);
    if (!b) break;
    all.push(b);
  }
  return all;
}
const many = (kind: BuildingKind, n = 80) => {
  const w = new World();
  w.addRoad(straight({ x: -4800, y: 0 }, { x: -3000, y: 0 }), 'street', 0);
  w.commit();
  const seg = [...w.net.segs.values()][0];
  return Array.from({ length: n }, (_, k) => planBuilding(w.net, kind, seg, 0.5, 1, k + 1));
};
const global = (b: Building) => (styleById(b.style)?.regions['*'] ?? 0) > 0;
const DENSE = Object.keys(HOUSE_LOTS) as RegionKey[];

describe('the real-places fixes', () => {
  afterEach(() => { forceRegion(null); });

  it('outside North America builds only its own styles where it has them; North America keeps the global set', () => {
    for (const r of REGIONS) {
      forceRegion(r.key);
      for (const kind of ['house', 'rowhouse', 'walkup', 'storefront'] as const) {
        const share = many(kind).filter(global).length / 80;
        if (keepsGlobal(r.key)) expect(share, `${r.key} ${kind}`).toBeGreaterThan(0.1);
        else expect(share, `${r.key} ${kind}`).toBe(0);
      }
    }
  });

  it('no bright teal, blue or purple roofs on houses outside North America', () => {
    const bright = new Set(['#2c6fd0', '#1f8a6a', '#7a3fb0', '#2b4f8f']);
    for (const r of REGIONS.filter((x) => !keepsGlobal(x.key))) {
      forceRegion(r.key);
      for (const b of many('house', 60)) for (const k of b.blocks) expect(bright.has(k.roofColor ?? '') || (k.w === 0 && bright.has(k.color)), r.key).toBe(false);
    }
  });

  it('where houses fill their plots, a street is packed wall to wall on narrow lots with no lawn; elsewhere houses stay detached', () => {
    for (const r of DENSE) {
      forceRegion(r);
      expect(packs('house'), r).toBe(true);
      const row = packedRow(), lots = HOUSE_LOTS[r]!;
      expect(row.length, r).toBeGreaterThan(180 / lots.maxW - 2);
      for (const b of row) { expect(b.w, r).toBeGreaterThanOrEqual(lots.minW - 0.1); expect(b.w, r).toBeLessThanOrEqual(lots.maxW + 0.1); }
      // (the side is used up: nothing left wider than a lot)
      const { w, seg } = street();
      expect(frontRuns(w.net, seg, 1, row).every((x) => x.len < lots.minW), r).toBe(true);
      // The house spans nearly its whole lot, and the yard behind it is paved or bare earth.
      for (const b of row) {
        const main = b.blocks.filter((k) => !k.plain && k.h >= 2.5).reduce((a, k) => (k.w > a.w ? k : a));
        expect(main.w / b.w, `${r} ${styleKey(b)}`).toBeGreaterThan(styleKey(b) === 'courtyardHouse' ? 0.85 : 0.6);
        expect(b.paved.some((p) => p.v + p.d / 2 > b.d - 1), `${r} ${styleKey(b)} yard`).toBe(true);
      }
    }
    for (const r of ['britishIsles', 'northAmerica', 'nordic', 'oceania'] as const) { forceRegion(r); expect(packs('house'), r).toBe(false); }
  });

  it('Southeast Asian suburbs are mostly link houses with a car porch, a row built to one design', () => {
    forceRegion('southeastAsia');
    const row = packedRow(), links = row.filter((b) => styleKey(b) === 'linkHouse');
    expect(links.length / row.length).toBeGreaterThan(0.6);
    // (one of three designs down a street side: under a long roof of tiles, broken by party walls and bays; a flat-roofed box; three storeys)
    const main = (b: Building) => b.blocks.find((k) => !k.plain && k.h > 2.5)!;
    expect(new Set(links.map((b) => main(b).h)).size).toBe(1);
    for (const b of links) {
      const k = main(b);
      if (k.roof === 'gable') { expect(k).toMatchObject({ h: 6.4, tiles: true }); expect(b.blocks.some((x) => x.plain && x.w === 0.3 && x.roof === 'gable')).toBe(true); } // (its party wall)
      else expect([7, 9.3]).toContain(k.h);
      expect(b.blocks.some((k) => k.plain && k.y0 === 2.8)).toBe(true); // (the porch)
      expect(b.spaces.length).toBe(1);
    }
  });

  it('cities are taller where ordinary housing is: five to ten floors in MENA, South Asia and China; tower estates of 20 to 30 floors in China', () => {
    const tallest = (r: RegionKey, kind: BuildingKind, style: string) => { forceRegion(r); return many(kind, 60).filter((b) => styleKey(b) === style).map(heightOf); };
    for (const h of tallest('mena', 'walkup', 'menaWalkup')) { expect(h).toBeGreaterThanOrEqual(5 * 3.1 - 0.01); expect(h).toBeLessThanOrEqual(8 * 3.1 + 0.01); }
    for (const h of tallest('southAsia', 'walkup', 'southAsiaWalkup')) expect(h).toBeGreaterThanOrEqual(4 * 3.1 - 0.01);
    for (const h of tallest('china', 'walkup', 'chinaWalkup')) expect(h).toBeGreaterThanOrEqual(5 * 3.1 - 0.01);
    for (const h of tallest('mena', 'apartments', 'menaBlock')) expect(h).toBeGreaterThanOrEqual(18 - 0.01);
    const towers = tallest('china', 'apartments', 'chinaTowers');
    expect(towers.length).toBeGreaterThan(10);
    for (const h of towers) { expect(h).toBeGreaterThanOrEqual(60); expect(h).toBeLessThanOrEqual(90); }
  });

  it('house compounds are bare earth where nobody keeps a lawn, the bare ground of the land round them: red in West Africa, sand in MENA', () => {
    // (the terrain's bare colour for the place, a touch darker: world/climate.ts bareColour)
    const near = (hex: string | null, to: string) => { const d = [1, 3, 5].map((i) => Math.abs(parseInt(hex!.slice(i, i + 2), 16) - parseInt(to.slice(i, i + 2), 16))); return Math.max(...d) <= 24; };
    const lagos = yardEarth('subSaharan', 0.3, 0.95, 1), nairobi = yardEarth('subSaharan', 0.45, 0.75, 0);
    expect(near(lagos, RED_EARTH)).toBe(true); expect(near(nairobi, RED_EARTH)).toBe(false); // (laterite where the land is red, not everywhere)
    const bare = bareColour({ dryness: 0.45, warmth: 0.75 }, 0).map((x) => Math.round(x * 255));
    expect(nairobi).toBe('#' + bare.map((x) => Math.round(x * 0.94).toString(16).padStart(2, '0')).join(''));
    expect(near(yardEarth('mena', 0.9, 0.85), SAND_EARTH)).toBe(true);
    expect(near(yardEarth('southAsia', 0.5), DUST_EARTH)).toBe(true); expect(yardEarth('southAsia', 0.2)).toBeNull();
    for (const r of ['nordic', 'britishIsles', 'northAmerica', 'japanKorea']) expect(yardEarth(r, 0.5)).toBeNull();
    forceRegion(null); setDryness(0);
  });

  it('gardens behind rowhouses, walk-ups and flats, and the ground inside blocks, are the terrain itself everywhere: nothing drawn over the land', () => {
    // (they were bare earth in the climate's bare colour in Africa, MENA and dry South Asia: a tan block behind every terrace wherever the
    // land round it is grass, as the terrain draws most of it even where it is dry)
    for (const [r, dryness, warmth, flavour] of [['subSaharan', 0.3, 0.95, 1], ['subSaharan', 0.55, 0.8, 0], ['mena', 0.9, 0.85, 0], ['southAsia', 0.6, 0.9, 0], ['britishIsles', 0.08, 0.3, 0]] as const) {
      forceRegion(r); setDryness(dryness, warmth, flavour);
      expect(materialOf('garden'), r).toBeNull();
      expect(interiorVote(many('house', 1)[0]), r).toBeNull();
      for (const kind of ['rowhouse', 'walkup', 'apartments'] as const) {
        const b = many(kind, 1)[0];
        if (!groundPatches(b).some((p) => p.kind === 'garden')) continue;
        const m = new MeshBuilder();
        drawLotGround(m, b, false, ['#3f7d2c']);
        // (no flat patch in the earth's colour: the patches drawn are the frontage, the forecourt and the paving)
        const drawn = groundPatches(b).filter((p) => materialOf(p.kind)).length;
        expect(m.n / 18, `${r} ${kind}`).toBeLessThanOrEqual(drawn);
      }
    }
    forceRegion(null); setDryness(0);
  });

  it('utility poles and overhead wires line the streets in Japan and Korea, Latin America, and South and Southeast Asia; wires only up close', () => {
    const all = { x0: -1e5, x1: 1e5, y0: -1e5, y1: 1e5 };
    const lights = (r: RegionKey | null) => {
      forceRegion(r);
      const { w } = street(), l = new Streetlights();
      l.update(w.net.snapshot());
      return l;
    };
    for (const r of ['japanKorea', 'latinAmerica', 'southAsia', 'southeastAsia'] as const) {
      const l = lights(r), meshes = l.group.children as InstancedMesh[];
      expect(meshes.length, r).toBe(2); // (the lamps join the scene square by square, as the view comes over them)
      const [poles, wires] = meshes;
      expect(poles.count, r).toBeGreaterThan(10); // (three streets of 200 m: a pole every 30 m)
      const segs = [...street().w.net.segs.values()].length; // (three wires a span, none across a junction: one span fewer than poles on each road)
      expect(wires.count, r).toBe(3 * (poles.count - segs));
      l.frame(60, all); expect(wires.visible).toBe(true); expect(poles.visible).toBe(true);
      l.frame(300, all); expect(wires.visible).toBe(false); expect(poles.visible).toBe(true);
    }
    for (const r of [null, 'britishIsles', 'mena', 'china'] as const) {
      const l = lights(r), lamps = () => l.group.children.length;
      expect(lamps(), String(r)).toBe(0);
      l.frame(60, all); expect(lamps(), String(r)).toBeGreaterThan(0); expect(lamps() % 2).toBe(0); // (poles and pools)
      l.frame(60, { x0: 1e6, x1: 1e6 + 100, y0: 1e6, y1: 1e6 + 100 }); expect(lamps(), String(r)).toBe(0);
    }
  });

  it('a packed house costs no more than a detached one did, up close', () => {
    forceRegion(null);
    const before = many('house', 60).reduce((n, b) => n + buildingChunk(b).P.length / 9, 0) / 60;
    for (const r of DENSE) {
      forceRegion(r);
      const row = packedRow(), mean = row.reduce((n, b) => n + buildingChunk(b).P.length / 9, 0) / row.length;
      expect(mean, r).toBeLessThan(before * 1.2);
    }
  });
});
