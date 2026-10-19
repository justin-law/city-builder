import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { applyCommand } from '../src/online/commands';
import { centreOf, isSchool, isUtility } from '../src/world/buildings';
import { addFoliage, foliageStamps } from '../src/world/foliage';
import { setMap } from '../src/world/maps';
import { fromLonLat, LAND, NYC_MANHATTAN_CROSSINGS, NYC_MANHATTAN_PIECES, onStatenIsland } from '../src/world/nyc';
import { PLOT, plotsOnSharedRoads, splitAtPlotBorders } from '../src/world/plots';
import { buildNYC, MANHATTAN_FIRST_AGAIN, MANHATTAN_STREET_BY_STREET, restoreFirstManhattan } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

const ll = ([lon, lat]: [number, number]) => fromLonLat(lon, lat);
const island = LAND.manhattan.map(ll);
function onIsland(p: V2): boolean {
  let inside = false;
  for (let i = 0, j = island.length - 1; i < island.length; j = i++) {
    const a = island[i], b = island[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Load a save as the server does: fromSave, the restore, and the tidy-up every load does. */
function load(save: SaveData): { w: World; restored: boolean } {
  const w = new World();
  fromSave(JSON.parse(JSON.stringify(save)) as SaveData, w);
  const restored = restoreFirstManhattan(w);
  splitAtPlotBorders(w.net);
  w.plots!.clearUnheldZones(w.net);
  w.commit();
  return { w, restored };
}

const r2 = (v: number) => Math.round(v * 100) / 100;
/** Everything on players' land (and the shared roads they laid), as text. */
function players(w: World): string {
  const plots = w.plots!, mine = (p: V2) => !!plots.ownerAt(p);
  const segs = [...w.net.segs.values()].filter((s) => mine(w.net.nodes.get(s.a)!) || mine(w.net.nodes.get(s.b)!) || mine(w.net.pointAt(s, 0.5)))
    .map((s) => { const a = w.net.nodes.get(s.a)!, b = w.net.nodes.get(s.b)!; return JSON.stringify([s.type, s.lanes, r2(a.x), r2(a.y), r2(b.x), r2(b.y), s.zones ?? null, s.owner ?? '']); }).sort();
  const buildings = [...w.buildings.values()].filter((b) => mine({ x: b.ox, y: b.oy })).map((b) => JSON.stringify({ ...b, access: b.access ? { ...b.access, seg: 0 } : null })).sort();
  const routes = w.routes.filter((x) => x.owner).map((x) => JSON.stringify(x)).sort();
  return JSON.stringify({ plots: w.plots!.save(), segs, buildings, routes, goals: w.goals.save() });
}

/** What nobody holds, counted. */
function shared(w: World): { buildings: number; utilities: number; households: number; lines: number } {
  const free = [...w.buildings.values()].filter((b) => !w.plots!.ownerAt({ x: b.ox, y: b.oy }));
  return { buildings: free.length, utilities: free.filter((b) => isUtility(b.kind) || isSchool(b.kind)).length, households: free.reduce((n, b) => n + b.households, 0), lines: w.routes.filter((x) => !x.owner).length };
}

describe('putting the first Manhattan back', () => {
  beforeAll(() => { setMap('nyc'); });
  afterAll(() => { setMap('region'); });

  /** The first New York (design 0) with two towns on Staten Island: streets, houses, a subway line, and a shared road one of them laid across land nobody holds. */
  function firstNewYork(): { save: SaveData; fresh: World; laid: V2 } {
    const w = new World();
    buildNYC(w);
    const fresh = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'region', 8 * 3600))) as SaveData, fresh);
    const plots = w.plots!;
    const dry = (k: number) => { const c = plots.corner(k); for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) if (waterDepth(c.x + 60 + a * 125, c.y + 60 + b * 125) > -10) return false; return true; };
    const ks = [...plotsOnSharedRoads()].filter((k) => dry(k) && onStatenIsland({ x: plots.corner(k).x + PLOT / 2, y: plots.corner(k).y + PLOT / 2 })).sort((a, b) => a - b);
    expect(ks.length).toBeGreaterThan(4);
    let laid: V2 | null = null;
    for (const [id, k] of [['ann', ks[0]], ['bob', ks[Math.floor(ks.length / 2)]]] as const) {
      plots.as(id);
      plots.grant(id, 500);
      plots.pay(id, 20_000_000);
      expect(applyCommand(w, { t: 'claim', plot: k }).ok).toBe(true);
      const c = plots.corner(k);
      for (const dx of [125, 375]) applyCommand(w, { t: 'road', c: straight({ x: c.x + dx, y: c.y + 15 }, { x: c.x + dx, y: c.y + PLOT - 15 }), type: 'street', level: 0, bridge: 'auto' });
      applyCommand(w, { t: 'road', c: straight({ x: c.x + 15, y: c.y + 250 }, { x: c.x + PLOT - 15, y: c.y + 250 }), type: 'street', level: 0, bridge: 'auto' });
      w.commit();
      for (const dx of [125, 375]) for (const dy of [100, 400]) applyCommand(w, { t: 'subdivide', p: { x: c.x + dx, y: c.y + dy } });
      w.commit();
      w.goals.setTier(id, 5);
      expect(applyCommand(w, { t: 'route', stops: [{ x: c.x + 125, y: c.y + 100 }, { x: c.x + 375, y: c.y + 400 }], metro: true }).text).toMatch(/opened|$/);
      // A street out of the plot across land nobody holds: a shared road now, which stays.
      if (!laid) for (const [x0, y0, x1, y1] of [[c.x + 15, c.y + 250, c.x - 400, c.y + 250], [c.x + PLOT - 15, c.y + 250, c.x + PLOT + 400, c.y + 250], [c.x + 250, c.y + 15, c.x + 250, c.y - 400], [c.x + 250, c.y + PLOT - 15, c.x + 250, c.y + PLOT + 400]]) {
        const far = { x: x1, y: y1 };
        if (waterDepth(far.x, far.y) > -5 || plots.ownerAt(far)) continue;
        if (applyCommand(w, { t: 'road', c: straight({ x: x0, y: y0 }, far), type: 'street', level: 0, bridge: 'auto' }).ok) { laid = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }; w.commit(); break; }
      }
    }
    expect(laid).not.toBeNull();
    const save = JSON.parse(JSON.stringify(toSave(w, 'region', 9 * 3600))) as SaveData;
    delete (save.world as { manhattan?: number }).manhattan; // (the first New York never had one)
    return { save, fresh, laid: laid! };
  }

  /** The same world as the street-by-street Manhattan left it: the island's streets and buildings, its crossings, the MTA's lines, more utilities, trees in the parks. */
  function streetByStreet(first: SaveData): SaveData {
    const w = new World();
    fromSave(JSON.parse(JSON.stringify(first)) as SaveData, w);
    const net = w.net;
    // Downtown and the old shared roads over the island go...
    for (const b of [...w.buildings.values()]) if (onIsland(centreOf(b))) w.buildings.delete(b.id);
    for (const s of [...net.segs.values()]) { const m = net.pointAt(s, 0.5); if (onIsland(m) || onIsland(net.nodes.get(s.a)!) || onIsland(net.nodes.get(s.b)!)) net.removeSeg(s.id); }
    for (const line of NYC_MANHATTAN_PIECES) for (let i = 0; i + 1 < line.length; i++) { const m = ll(line[i]), n = ll(line[i + 1]), p = { x: (m.x + n.x) / 2, y: (m.y + n.y) / 2 }; const hit = net.nearestSeg(p, 5); if (hit) net.removeSeg(hit.seg.id); }
    // ...and a grid of streets with buildings on them takes their place,
    const o = fromLonLat(-73.975, 40.775);
    for (let k = 0; k < 6; k++) {
      w.addRoad(straight({ x: o.x + k * 80, y: o.y }, { x: o.x + k * 80, y: o.y + 600 }), 'street', 0);
      w.addRoad(straight({ x: o.x, y: o.y + k * 100 }, { x: o.x + 400, y: o.y + k * 100 }), 'street', 0);
    }
    w.commit();
    let placed = 0;
    for (let k = 0; k < 6; k++) for (let j = 0; j < 5; j++) { const plan = w.planAt('apartments', { x: o.x + k * 80 + 20, y: o.y + j * 100 + 50 }); if (plan?.ok) { w.place(plan.b); placed++; } }
    expect(placed).toBeGreaterThan(5);
    // with bridges and tunnels off the island (lanes and all),
    for (const line of NYC_MANHATTAN_CROSSINGS.slice(9, 12)) for (let i = 0; i + 1 < line.length; i++) for (const id of w.addRoad(straight(ll(line[i]), ll(line[i + 1])), 'avenue', 0)) if (net.segs.has(id)) net.setLanes(id, 4);
    // the subway and railways,
    w.addRoute([fromLonLat(-73.97, 40.76), fromLonLat(-73.95, 40.8)], 4, false, true);
    w.addRoute([fromLonLat(-74.0, 40.72), fromLonLat(-74.1, 40.6)], 3, false, true, true);
    // more utilities out in the Meadowlands, and trees in the park.
    const plan = w.planAt('power', { x: (fromLonLat(-74.17, 40.735).x + fromLonLat(-74.255, 40.73).x) / 2, y: (fromLonLat(-74.17, 40.735).y + fromLonLat(-74.255, 40.73).y) / 2 + 60 });
    if (plan?.ok) w.place(plan.b);
    addFoliage({ ...fromLonLat(-73.965, 40.78), r: 48, kind: 'woods' });
    w.manhattanDesign = MANHATTAN_STREET_BY_STREET;
    splitAtPlotBorders(net);
    w.commit();
    return JSON.parse(JSON.stringify(toSave(w, 'region', 9 * 3600))) as SaveData;
  }

  it('a new New York starts with the first Manhattan, and is never restored', () => {
    const w = new World();
    buildNYC(w);
    expect(w.manhattanDesign).toBe(MANHATTAN_FIRST_AGAIN);
    expect(w.routes).toHaveLength(0);
    expect(w.buildings.size).toBeLessThan(400);
    const { w: again, restored } = load(toSave(w, 'region', 0));
    expect(restored).toBe(false);
    expect(again.manhattanDesign).toBe(MANHATTAN_FIRST_AGAIN);
  });

  it('a world saved with the street-by-street Manhattan gets the first one back once, players\' land and all left as it was', () => {
    const { save: first, fresh, laid } = firstNewYork();
    const heavy = streetByStreet(first);
    // (as saved, without the restore, for comparison)
    const raw = new World();
    fromSave(JSON.parse(JSON.stringify(heavy)) as SaveData, raw);
    const before = load(JSON.parse(JSON.stringify(heavy)) as SaveData);
    expect(raw.manhattanDesign).toBe(MANHATTAN_STREET_BY_STREET);
    expect(shared(raw).lines).toBe(2);

    expect(before.restored).toBe(true);
    const w = before.w;
    expect(w.manhattanDesign).toBe(MANHATTAN_FIRST_AGAIN);
    // Players' land, buildings, money, standing and their own lines exactly as they were.
    expect(players(w)).toBe(players(raw));
    expect(w.routes.filter((x) => x.owner)).toHaveLength(2);
    // The shared road a player laid across land nobody holds is still there.
    expect(w.net.nearestSeg(laid, 3)).not.toBeNull();
    // What nobody holds is New York's first day again: downtown in Midtown, its utilities and schools, no MTA lines, no trees in the park.
    expect(shared(w)).toEqual(shared(fresh));
    expect(foliageStamps().filter((f) => onIsland(f))).toHaveLength(0);
    for (const b of w.buildings.values()) if (!w.plots!.ownerAt(centreOf(b)) && onIsland(centreOf(b))) expect(isUtility(b.kind)).toBe(false);
    const segsOn = (x: World) => [...x.net.segs.values()].filter((s) => onIsland(x.net.pointAt(s, 0.5))).length;
    expect(segsOn(w)).toBe(segsOn(fresh));
    for (const s of w.net.segs.values()) if (!w.plots!.ownerAt(w.net.pointAt(s, 0.5)) && s.type === 'avenue' && !onIsland(w.net.pointAt(s, 0.5))) expect(s.lanes).toBeLessThanOrEqual(3);

    // Loaded again, it is not restored again, and nothing changes.
    const again = load(toSave(w, 'region', 9 * 3600));
    expect(again.restored).toBe(false);
    expect(players(again.w)).toBe(players(raw));
    expect(again.w.buildings.size).toBe(w.buildings.size);
  }, 60_000);

  it('the first New York, saved before Manhattan was ever rebuilt, loads as it is: neither rebuild runs on it', () => {
    const { save: first } = firstNewYork();
    const raw = new World();
    fromSave(JSON.parse(JSON.stringify(first)) as SaveData, raw);
    splitAtPlotBorders(raw.net);
    expect(raw.manhattanDesign).toBe(0);
    const { w, restored } = load(first);
    expect(restored).toBe(false);
    expect(w.manhattanDesign).toBe(0);
    expect(w.buildings.size).toBe(raw.buildings.size);
    expect(w.net.segs.size).toBe(raw.net.segs.size);
    expect(players(w)).toBe(players(raw));
  }, 60_000);

  it('does nothing off the New York map', () => {
    setMap('region');
    const w = new World();
    w.manhattanDesign = MANHATTAN_STREET_BY_STREET;
    expect(restoreFirstManhattan(w)).toBe(false);
    setMap('nyc');
  });
});
