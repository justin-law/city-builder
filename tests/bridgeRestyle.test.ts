import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { energyCost, SHARED_RESTYLE_COST } from '../src/online/shared';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

// Across the west lake (water.test.ts): a street from shore to shore is one bridge piece with dry road either side.
const ACROSS = straight({ x: -1350, y: -960 }, { x: -800, y: -960 });
/** The same in the shared world, as a stroke of two pieces (one road command builds up to 400 m): a crossing of two bridge pieces. */
const STROKE: Command = { t: 'road', c: straight({ x: -1350, y: -960 }, { x: -1075, y: -960 }), then: [straight({ x: -1075, y: -960 }, { x: -800, y: -960 })], type: 'street', level: 0, bridge: 'truss' };
const decks = (w: World) => [...w.net.segs.values()].filter((s) => s.bridge && s.owner);

function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  return w;
}

/** The bridge across the lake, cut in two mid-span: a crossing of two pieces. */
function splitBridge(w: World): number[] {
  const deck = [...w.net.segs.values()].find((s) => s.bridge)!;
  w.net.splitSeg(deck.id, 0.5);
  return [...w.net.segs.values()].filter((s) => s.bridge).map((s) => s.id);
}

describe('rebuilding a bridge', () => {
  it('finds every piece of a crossing, and only those', () => {
    const w = new World();
    w.addRoad(ACROSS, 'street', 0, 'truss');
    const pieces = splitBridge(w);
    expect(pieces.length).toBe(2);
    expect(w.bridgeCrossing(pieces[0]).map((s) => s.id).sort()).toEqual([...pieces].sort());
    // (the dry road either side isn't part of it, nor is a road that isn't a bridge)
    const dry = [...w.net.segs.values()].find((s) => !s.bridge)!;
    expect(w.bridgeCrossing(dry.id)).toEqual([]);
  });

  it('carries on straight through a junction mid-span, and leaves the side road out', () => {
    const w = new World();
    w.addRoad(ACROSS, 'street', 0, 'truss');
    const deck = [...w.net.segs.values()].find((s) => s.bridge)!, mid = w.net.pointAt(deck, 0.5);
    w.addRoad(straight(mid, { x: mid.x, y: mid.y + 120 }), 'street', 0, 'truss');
    const along = [...w.net.segs.values()].filter((s) => s.bridge && Math.abs(w.net.pointAt(s, 0.5).y - mid.y) < 1);
    const side = [...w.net.segs.values()].filter((s) => s.bridge && !along.includes(s));
    expect(along.length).toBe(2);
    expect(side.length).toBeGreaterThan(0);
    const crossing = w.bridgeCrossing(along[0].id);
    expect(crossing.map((s) => s.id).sort()).toEqual(along.map((s) => s.id).sort());
  });

  it('rebuilds the whole crossing in single player, charging for every piece, and puts each back', () => {
    const w = new World();
    w.addRoad(ACROSS, 'street', 0, 'truss');
    const pieces = splitBridge(w).map((id) => w.net.segs.get(id)!);
    const crossing = w.bridgeCrossing(pieces[0].id);
    expect(w.crossingCost(crossing, 'suspension')).toBeGreaterThan(w.crossingCost([pieces[0]], 'suspension'));
    expect(w.crossingCost(crossing, 'suspension')).toBeGreaterThan(w.crossingCost(crossing, 'beam'));
    const was = w.restyleCrossing(crossing, 'suspension');
    expect(pieces.every((s) => s.bridge === 'suspension')).toBe(true);
    for (const x of was) w.restyleBridge(x.id, x.was);
    expect(pieces.every((s) => s.bridge === 'truss')).toBe(true);
  });
});

describe('rebuilding a bridge in the shared world', () => {
  it('rebuilds your own bridge, all of it, and undoes it', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', STROKE).ok).toBe(true);
    const pieces = decks(w);
    expect(pieces.length).toBe(2);
    expect(pieces.every((s) => s.owner === 'ann')).toBe(true);
    const r = run(w, 'ann', { t: 'restyle', seg: pieces[1].id, style: 'cablestay' });
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/cable-stayed/);
    expect(pieces.every((s) => s.bridge === 'cablestay')).toBe(true);
    expect(r.ok && r.undo!()).toBeNull();
    expect(pieces.every((s) => s.bridge === 'truss')).toBe(true);
  });

  it('will not undo over a bridge rebuilt again since', () => {
    const w = sharedWorld();
    run(w, 'ann', STROKE);
    const deck = decks(w)[0];
    const first = run(w, 'ann', { t: 'restyle', seg: deck.id, style: 'arch' });
    expect(run(w, 'ann', { t: 'restyle', seg: deck.id, style: 'beam' }).ok).toBe(true);
    expect(first.ok && first.undo!()).toMatch(/changed since/);
    expect(deck.bridge).toBe('beam');
  });

  it('refuses someone else\'s bridge, the same style, and a style that does not exist', () => {
    const w = sharedWorld();
    run(w, 'ann', STROKE);
    const deck = decks(w)[0];
    expect(run(w, 'bob', { t: 'restyle', seg: deck.id, style: 'arch' }).text).toMatch(/Someone else built that bridge/);
    expect(deck.bridge).toBe('truss');
    expect(run(w, 'ann', { t: 'restyle', seg: deck.id, style: 'truss' }).text).toMatch(/already/);
    expect(run(w, 'ann', { t: 'restyle', seg: deck.id, style: 'golden' as never }).text).toMatch(/No such bridge/);
    const dry = [...w.net.segs.values()].find((s) => !s.bridge && s.owner === 'ann')!;
    expect(run(w, 'ann', { t: 'restyle', seg: dry.id, style: 'arch' }).text).toMatch(/No bridge/);
  });

  it('rebuilds only your part of a crossing that is partly someone else\'s, and none of it for anyone else', () => {
    // (it used to refuse the whole of your own bridge: docs/permissions-audit.md 16)
    const w = sharedWorld();
    run(w, 'ann', STROKE);
    const [a, b] = decks(w);
    b.owner = 'bob';
    expect(run(w, 'ann', { t: 'restyle', seg: a.id, style: 'arch' }).ok).toBe(true);
    expect(a.bridge).toBe('arch');
    expect(b.bridge).toBe('truss');
    expect(run(w, 'carol', { t: 'restyle', seg: b.id, style: 'arch' }).ok).toBe(false);
  });

  it('charges energy', () => {
    expect(energyCost({ t: 'restyle', seg: 1, style: 'arch' })).toBe(SHARED_RESTYLE_COST);
    expect(SHARED_RESTYLE_COST).toBeGreaterThan(0);
  });
});
