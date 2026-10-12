import { bez, cubicLength, tangent, type Cubic, type V2 } from '../net/geometry';
import type { BridgeChoice } from '../net/bridges';
import { ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';
import { KINDS, type BuildingKind } from '../world/buildings';
import { PLOT_CLASSES } from '../world/plots';
import type { World } from '../world/world';
import { setZone, zoneable, zoneOf, ZONES, type ZoneId } from '../world/zoning';

/**
 * Online play: every edit a player makes travels to the server as one of these
 * commands. The server checks it against the land rules for that player,
 * applies it to the one shared world, and sends everyone the result.
 */
export type Command =
  | { t: 'claim'; plot: number }
  | { t: 'road'; c: Cubic; type: RoadTypeId; level: number; bridge: BridgeChoice }
  | { t: 'bulldoze'; p: V2 }
  | { t: 'zone'; p: V2; zone: ZoneId | null }
  | { t: 'place'; kind: BuildingKind; p: V2 }
  | { t: 'subdivide'; p: V2 }
  | { t: 'lanes'; p: V2; d: 1 | -1 }
  | { t: 'control'; p: V2; control: 'signal' | 'priority' | 'stop' };

export type Result = { ok: true; text: string } | { ok: false; text: string };
const no = (text: string): Result => ({ ok: false, text });
const yes = (text: string): Result => ({ ok: true, text });

/** Kinds a player may place by hand online (everything else is built by developers on zoned land). */
const PLACEABLE = new Set<BuildingKind>(['power', 'waterworks', 'landfill']);

/**
 * Apply a command for the player the world's plots are currently speaking for
 * (`world.plots.as(player)`). Does not commit: the caller does, once.
 */
export function applyCommand(w: World, cmd: Command): Result {
  const plots = w.plots;
  if (!plots) return no('This world has no plots.');
  const net = w.net;
  switch (cmd.t) {
    case 'claim': {
      const cost = plots.claimCost(cmd.plot), err = plots.claim(cmd.plot);
      if (err) return no(err);
      const cls = PLOT_CLASSES[plots.classOf(cmd.plot)];
      return yes(`${cls.name} plot claimed${cost ? ` for ${cost} influence` : ' (your first is free)'}. ${cls.blurb}`);
    }
    case 'road': {
      const t = ROAD_TYPES[cmd.type];
      if (!t || t.hidden) return no('No such road.');
      const len = cubicLength(cmd.c);
      if (!(len >= 8 && len < 3000)) return no('That road is too short or too long.');
      const mid = bez(cmd.c, 0.5);
      const err = plots.roadError(cmd.c) ?? plots.downtownFee(mid, true);
      if (err) return no(err);
      const victims = w.roadVictims(cmd.c, cmd.type, cmd.level < 0);
      if (victims.some((b) => !plots.owns({ x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 }))) return no('That road would knock down a building on land you do not hold.');
      for (const b of victims) w.removeBuilding(b.id);
      const ids = w.addRoad(cmd.c, cmd.type, Math.max(-1, Math.min(2, cmd.level | 0)), cmd.bridge);
      if (!ids.length) return no('That road could not be built there.');
      plots.downtownFee(mid);
      return yes(`${t.name}${cmd.level < 0 ? ' tunnel' : ''} built (${Math.round(len)} m)${victims.length ? `. ${victims.length} building${victims.length > 1 ? 's' : ''} condemned.` : '.'}`);
    }
    case 'bulldoze': {
      const b = w.buildingAt(cmd.p);
      const hit = b ? null : net.nearestSeg(cmd.p, 4);
      const at = b ? { x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 } : hit ? net.pointAt(hit.seg, 0.5) : null;
      if (!at) return no('Nothing to bulldoze there.');
      const err = (hit && plots.shared(at) ? 'That road is shared: nobody owns it, and nobody may remove it.' : null) ?? plots.landError(at) ?? plots.downtownFee(at);
      if (err) return no(err);
      if (b) { w.removeBuilding(b.id); return yes(`${KINDS[b.kind].name} bulldozed. The neighbours noticed.`); }
      net.removeSeg(hit!.seg.id);
      return yes('Road removed.');
    }
    case 'zone': {
      const hit = net.nearestSeg(cmd.p, 30, zoneable);
      if (!hit) return no('Zones go along streets, avenues and stroads.');
      const tg = tangent(net.cubic(hit.seg), hit.t);
      const d = (cmd.p.x - hit.pt.x) * tg.y - (cmd.p.y - hit.pt.y) * tg.x; // + to the right of travel
      const side: 1 | -1 | 0 = Math.abs(d) < net.halfWidth(hit.seg) ? 0 : d > 0 ? 1 : -1;
      const sides = side === 0 ? ([1, -1] as const) : ([side] as const);
      if (sides.every((s) => (zoneOf(hit.seg, s) ?? null) === cmd.zone)) return yes('');
      if (cmd.zone && !ZONES[cmd.zone]) return no('No such zone.');
      const off = net.halfWidth(hit.seg) + 15;
      for (const s of sides) {
        const q = { x: hit.pt.x + tg.y * s * off, y: hit.pt.y - tg.x * s * off };
        const err = plots.landError(q) ?? (cmd.zone ? plots.zoneError(q, cmd.zone, hit.seg.type) : null) ?? plots.downtownFee(q);
        if (err) return no(err);
      }
      setZone(hit.seg, side, cmd.zone);
      return yes(cmd.zone ? `Zoned ${ZONES[cmd.zone].name.toLowerCase()}. Developers will build there when there's demand.` : 'Zoning cleared.');
    }
    case 'place': {
      if (!PLACEABLE.has(cmd.kind)) return no('Developers build that on zoned land; it cannot be placed by hand online.');
      const plan = w.planAt(cmd.kind, cmd.p);
      if (!plan) return no('Must face a street, avenue or stroad');
      if (!plan.ok) return no('Blocked by a road or another lot');
      const centre = { x: plan.b.ox + plan.b.vx * plan.b.d / 2, y: plan.b.oy + plan.b.vy * plan.b.d / 2 };
      const err = plots.landError(centre) ?? plots.downtownFee(centre);
      if (err) return no(err);
      w.place(plan.b);
      return yes(`${KINDS[cmd.kind].name} built.`);
    }
    case 'subdivide': {
      const hit = net.nearestSeg(cmd.p, 6, (s) => ROAD_TYPES[s.type].access);
      if (!hit) return no('Click a street, avenue or stroad to line it with houses');
      const tg = tangent(net.cubic(hit.seg), hit.t), off = net.halfWidth(hit.seg) + 15;
      const err = [1, -1].map((s) => plots.landError({ x: hit.pt.x + tg.y * s * off, y: hit.pt.y - tg.x * s * off })).find((e) => e) ?? plots.downtownFee(hit.pt);
      if (err) return no(err);
      const n = w.subdivide(hit.seg);
      if (!n) return no('No room for houses here');
      setZone(hit.seg, 0, 'res-low');
      return yes(`${n} houses built. Every one comes with a two-car driveway.`);
    }
    case 'lanes': {
      const hit = net.nearestSeg(cmd.p, 6);
      if (!hit) return no('Click a road.');
      const at = net.pointAt(hit.seg, 0.5);
      const err = plots.shared(at) ? null : plots.landError(at); // anyone may widen a shared road
      if (err) return no(err);
      const before = hit.seg.lanes;
      if (!net.setLanes(hit.seg.id, before + cmd.d)) return no(`${ROAD_TYPES[hit.seg.type].name} already has ${before} lanes.`);
      return yes(cmd.d > 0 ? `One more lane! ${hit.seg.lanes} lanes each way now. Traffic is fixed (for now).` : `Lane removed: ${hit.seg.lanes} lanes each way.`);
    }
    case 'control': {
      const j = w.junctionAt(cmd.p);
      if (!j) return no('Click a junction where three or more roads meet');
      const err = plots.shared(j) ? null : plots.landError(j);
      if (err) return no(err);
      w.setControl(j.id, cmd.control === 'stop' ? 'yield' : cmd.control);
      return yes(cmd.control === 'signal' ? 'Traffic lights installed.' : cmd.control === 'priority' ? 'Priority set: the bigger road goes first.' : 'All-way stop: everyone stops, then takes turns.');
    }
  }
}
