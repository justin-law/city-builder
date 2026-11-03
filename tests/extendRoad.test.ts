import { describe, expect, it } from 'vitest';
import { roadToExtend } from '../src/input/extendRoad';
import { Tools } from '../src/input/tools';
import { straight, type V2 } from '../src/net/geometry';
import type { RoadTypeId } from '../src/net/roadTypes';
import { applyCommand, type Command } from '../src/online/commands';
import { applyShared } from '../src/online/shared';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** The road tool without a screen: the world, its messages, and (online) the commands it sends. */
function roadTool(w: World, pick: RoadTypeId, sent?: Command[]) {
  const said: string[] = [];
  const t = Object.create(Tools.prototype) as unknown as { click(p: V2): void; cancel(): void; carried: unknown; pts: V2[]; roadTail: V2 | null; roadType: RoadTypeId; level: number; locked: Tools['locked'] };
  Object.assign(t, {
    world: w, tool: 'road', curve: false, level: 0, oneDeck: false, deckChoice: 1, bridge: 'auto', pts: [], roadTail: null, mouse: null, keys: new Set(), locked: null, remote: sent ? (c: Command) => sent.push(c) : null, oneSide: false, bendMode: 'straight', parallelRef: null,
    ev: { onMessage: (m: string) => said.push(m), onToolChange: () => {}, onInfo: () => {} },
    refresh: () => {},
  });
  t.roadType = pick;
  return { t, said };
}
const newRoadAt = (w: World, p: V2) => w.net.nearestSeg(p, 2)!.seg;

describe('carrying on a road from its open end', () => {
  it('finds the road at an open end only, not partway along it or at a junction', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'stroad', 0);
    w.addRoad(straight({ x: 300, y: 0 }, { x: 300, y: 300 }), 'street', 0);
    expect(roadToExtend(w, { x: 0, y: 0 })).toEqual({ type: 'stroad', lanes: 3 });
    expect(roadToExtend(w, { x: 300, y: 300 })).toEqual({ type: 'street', lanes: 1 });
    expect(roadToExtend(w, { x: 150, y: 0 })).toBeNull(); // (partway along)
    expect(roadToExtend(w, { x: 300, y: 0 })).toBeNull(); // (where two roads meet)
    expect(roadToExtend(w, { x: 900, y: 900 })).toBeNull(); // (open ground)
  });

  it('counts lanes added to the road since, and passes over ramps', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'avenue', 0);
    w.addRoad(straight({ x: 0, y: 500 }, { x: 300, y: 500 }), 'ramp', 0);
    const up = w.laneChange(newRoadAt(w, { x: 150, y: 0 }).id, 1);
    if ('error' in up) throw new Error(up.error);
    up.apply();
    expect(roadToExtend(w, { x: 300, y: 0 })).toEqual({ type: 'avenue', lanes: 3 });
    expect(roadToExtend(w, { x: 300, y: 500 })).toBeNull();
  });

  it('takes a highway at its end, but not a lone carriageway', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'highway', 0);
    w.addRoad(straight({ x: 0, y: 900 }, { x: 600, y: 900 }), 'highway', 0, 'auto', true);
    const end = [...w.net.nodes.values()].find((n) => n.x > 500 && Math.abs(n.y) < 100)!;
    expect(roadToExtend(w, end)).toEqual({ type: 'highway', lanes: 3 });
    expect(roadToExtend(w, { x: 600, y: 900 })).toBeNull();
  });

  it('builds the road carried on, with its lanes, whichever road is picked, then goes back to the one picked', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'avenue', 0);
    w.net.setLanes(newRoadAt(w, { x: 150, y: 0 }).id, 3);
    const { t, said } = roadTool(w, 'street');
    t.click({ x: 300, y: 0 });
    expect(t.roadType).toBe('avenue'); // (what the Build menu and the preview go by)
    expect(said.at(-1)).toMatch(/^Carrying on the avenue: 3 lanes each way/);
    t.click({ x: 600, y: 0 });
    const built = newRoadAt(w, { x: 450, y: 0 });
    expect([built.type, built.lanes]).toEqual(['avenue', 3]);
    t.click({ x: 900, y: 0 }); // (click after click: the same road goes on)
    const more = newRoadAt(w, { x: 750, y: 0 });
    expect([more.type, more.lanes]).toEqual(['avenue', 3]);
    t.cancel();
    expect(t.roadType).toBe('street');
  });

  it('keeps the road picked partway along a road, at a junction and on open ground', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'avenue', 0);
    w.addRoad(straight({ x: 300, y: 0 }, { x: 300, y: 300 }), 'avenue', 0);
    for (const p of [{ x: 150, y: 0 }, { x: 300, y: 0 }, { x: 900, y: 900 }]) {
      const { t } = roadTool(w, 'street');
      t.click(p);
      expect(t.roadType).toBe('street');
    }
  });

  it('a road started elsewhere after one carried on goes back to the road picked', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'stroad', 0);
    const { t } = roadTool(w, 'street');
    t.roadTail = null;
    t.click({ x: 300, y: 0 });
    expect(t.roadType).toBe('stroad');
    t.pts = []; // (the mouse let go, or a finger's road ended)
    t.click({ x: 900, y: 900 });
    expect(t.roadType).toBe('street');
  });

  it('a road picked while carrying one on is the road in hand', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'stroad', 0);
    const { t } = roadTool(w, 'street');
    t.click({ x: 300, y: 0 });
    t.roadType = 'avenue'; // (what the shared world's tool picker does)
    expect(t.roadType).toBe('avenue');
    expect(t.carried).toBeNull();
  });

  it('leaves a road type it may not use yet as picked', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'stroad', 0);
    const { t } = roadTool(w, 'street');
    t.locked = () => 'Not yet';
    t.click({ x: 300, y: 0 });
    expect(t.roadType).toBe('street');
  });

  it('goes back to the height of the road picked after carrying on a raised road', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'highway', 1);
    const end = [...w.net.nodes.values()].find((n) => n.x > 500)!;
    const { t } = roadTool(w, 'street');
    t.click(end);
    expect(t.roadType).toBe('highway');
    expect(t.level).toBe(1);
    t.cancel();
    expect([t.roadType, t.level]).toEqual(['street', 0]);
  });

  it('online, sends the road carried on and the lanes it has', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'avenue', 0);
    const seg = newRoadAt(w, { x: 150, y: 0 });
    const sent: Command[] = [];
    const { t } = roadTool(w, 'street', sent);
    t.click({ x: 300, y: 0 });
    t.click({ x: 600, y: 0 });
    expect(sent[0]).toMatchObject({ t: 'road', type: 'avenue' });
    expect(sent[0]).not.toHaveProperty('lanes'); // (its kind's usual: nothing to say)
    w.net.setLanes(seg.id, 4);
    t.cancel();
    t.click({ x: 300, y: 0 });
    t.click({ x: 300, y: 300 });
    expect(sent[1]).toMatchObject({ t: 'road', type: 'avenue', lanes: 4 });
  });

  it('the servers build the lanes sent, within what that kind of road can have', () => {
    const shared = new World();
    const cmd = (c: ReturnType<typeof straight>, lanes: number): Command => ({ t: 'road', c, type: 'avenue', level: 0, bridge: 'auto', lanes });
    const c = straight({ x: 0, y: 0 }, { x: 300, y: 0 });
    expect(applyShared(shared, cmd(c, 9), 'ann', 0)).toMatchObject({ ok: false, text: 'No such road.' });
    expect(applyShared(shared, cmd(c, 4), 'ann', 0).ok).toBe(true);
    expect(newRoadAt(shared, { x: 150, y: 0 }).lanes).toBe(4);

    const w = new World();
    buildRegion(w);
    w.unlocks = {};
    w.plots!.as('ann');
    expect(applyCommand(w, { t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) }).ok).toBe(true);
    const on = straight({ x: -3750, y: 100 }, { x: -3750, y: 200 });
    expect(applyCommand(w, cmd(on, 1.5)).text).toBe('No such road.');
    expect(applyCommand(w, cmd(on, 4)).ok).toBe(true);
    expect(newRoadAt(w, { x: -3750, y: 150 }).lanes).toBe(4);
  });
});
