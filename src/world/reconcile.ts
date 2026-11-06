import { bez, cubicLength, tangent, type V2 } from '../net/geometry';
import type { RSeg } from '../net/network';
import { hasAccess } from '../net/roadTypes';
import { energyCost, buildingOwner } from '../online/shared';
import { centreOf, reattach, type Building } from './buildings';
import { waterDepth, waterSpans } from './water';
import type { World } from './world';

/**
 * Players may build on land before its survey has come in (server/cells.ts), on the coarse water there is. When the real water
 * arrives, what was built has to fit it. A road across a little water becomes a bridge, by the game's own bridge code; a road
 * that runs out into the water, or across more than a bridge could span, is cut back to the shore; zoning and buildings in the water go;
 * and a bridge over what turns out to be land is a road again. The energy for what went comes back, to whoever spent it.
 * Run with the world's water already the real one. It doesn't commit: the caller does, once.
 */

/** The most water a road is turned into a bridge across, in metres: past this it isn't a crossing the player can have meant. */
export const LONGEST_CROSSING = 1500;

export interface OwnerNote { bridged: number; cutMetres: number; buildings: number; zones: number; energy: number }
export interface Reconciled {
  /** Stretches of road that became bridges; bridges that are roads again; metres of road cut away; buildings and zoned sides gone; line stops gone. */
  bridged: number; unbridged: number; cutMetres: number; buildings: number; zones: number; stops: number;
  /** What it did to each player's work. */
  owners: Map<string, OwnerNote>;
}

const corners = (b: Building): V2[] => {
  const c = (a: number, e: number): V2 => ({ x: b.ox + b.ux * a + b.vx * e, y: b.oy + b.uy * a + b.vy * e });
  return [c(-b.w / 2, 0), c(b.w / 2, 0), c(b.w / 2, b.d), c(-b.w / 2, b.d)];
};

export function reconcileWater(w: World): Reconciled {
  const net = w.net, out: Reconciled = { bridged: 0, unbridged: 0, cutMetres: 0, buildings: 0, zones: 0, stops: 0, owners: new Map() };
  const note = (id: string | undefined) => {
    if (!id) return null;
    return out.owners.get(id) ?? out.owners.set(id, { bridged: 0, cutMetres: 0, buildings: 0, zones: 0, energy: 0 }).get(id)!;
  };

  // Bridges over nothing are roads.
  for (const s of [...net.segs.values()]) {
    if (s.bridge && !waterSpans(net.cubic(s)).length) { net.setBridge(s.id, undefined); out.unbridged++; }
  }

  // Buildings standing in the water.
  for (const b of [...w.buildings.values()]) {
    if (!corners(b).concat(centreOf(b)).some((p) => waterDepth(p.x, p.y) > 0)) continue;
    const who = buildingOwner(w, b), n = note(b.handPlaced ? who : undefined);
    w.removeBuilding(b.id);
    out.buildings++;
    if (n) { n.buildings++; n.energy += energyCost({ t: 'place', kind: b.kind, p: { x: b.ox, y: b.oy }, ...(b.size ? { size: b.size } : {}) }) ?? 0; }
  }

  // Roads in the water, in runs that touch.
  const wet = new Map<number, ReturnType<typeof waterSpans>>();
  for (const s of net.segs.values()) {
    if (s.bridge || s.tunnel) continue;
    const spans = waterSpans(net.cubic(s));
    if (spans.length) wet.set(s.id, spans);
  }
  const seen = new Set<number>();
  for (const start of [...wet.keys()]) {
    if (seen.has(start)) continue;
    const run = [start];
    seen.add(start);
    for (let i = 0; i < run.length; i++) {
      const s = net.segs.get(run[i])!;
      for (const n of [s.a, s.b]) for (const o of net.segsAt(n)) if (wet.has(o.id) && !seen.has(o.id)) { seen.add(o.id); run.push(o.id); }
    }
    // How much water, and how many ways it comes out onto land: the sides of its spans, and whatever carries on past its ends.
    const inRun = new Set(run);
    let metres = 0, ways = 0;
    for (const id of run) {
      const s = net.segs.get(id)!, spans = wet.get(id)!, L = cubicLength(net.cubic(s));
      for (const sp of spans) {
        metres += sp.len;
        for (const [t, node] of [[sp.ta, s.a], [1 - sp.tb, s.b]] as [number, number][]) {
          if (t * L > 3) { ways++; continue; }
          const n = net.nodes.get(node)!, on = net.segsAt(node).filter((o) => !inRun.has(o.id));
          if (n.border || on.length) ways++;
        }
      }
    }
    if (ways >= 2 && metres <= LONGEST_CROSSING) {
      const owners = new Set(run.map((id) => net.segs.get(id)!.owner));
      w.bridgeCrossings(run);
      out.bridged++;
      for (const who of owners) { const n = note(who); if (n) n.bridged++; }
      continue;
    }
    // Back to the shore on every side.
    for (const id of run) cutOut(w, id, out, note);
  }

  // Zoning that falls in the water: a bridge fronts nothing, nor does a side of a road along a shore.
  for (const s of net.segs.values()) {
    if (!s.zones || !hasAccess(s)) continue;
    const c = net.cubic(s), off = net.halfWidth(s) + 15;
    for (const [key, side] of [['r', 1], ['l', -1]] as const) {
      if (!s.zones[key]) continue;
      const inWater = s.bridge || [0.25, 0.5, 0.75].every((t) => { const p = bez(c, t), g = tangent(c, t); return waterDepth(p.x + g.y * side * off, p.y - g.x * side * off) > 0; });
      if (!inWater) continue;
      const by = s.zoneBy?.[key]?.[0], n = note(by);
      delete s.zones[key];
      if (s.zoneBy) delete s.zoneBy[key];
      net.version++;
      out.zones++;
      if (n) { n.zones++; n.energy += 1; }
    }
  }

  // A line's stops in the water come off it; a line with fewer than two left is gone.
  for (const r of [...w.routes]) {
    if (r.metro) continue;
    const kept = r.stops.filter((p) => waterDepth(p.x, p.y) <= 0 || !!net.nearestSeg(p, 12));
    if (kept.length === r.stops.length) continue;
    out.stops += r.stops.length - kept.length;
    r.stops = kept;
    if (kept.length < 2) w.removeRoute(r.id);
  }

  reattach(net, w.buildings.values());
  return out;
}

/** Take the wet parts out of a road. Each piece taken away is paid back, as a road is paid for: a point per 100 m. */
function cutOut(w: World, id: number, out: Reconciled, note: (who: string | undefined) => OwnerNote | null): void {
  const net = w.net;
  const piece = (s: RSeg) => {
    const m = cubicLength(net.cubic(s)), n = note(s.owner);
    out.cutMetres += m;
    if (n) { n.cutMetres += m; n.energy += Math.max(1, Math.ceil(m / 100)) * (net.nodes.get(s.a)!.level ? 2 : 1); }
    net.removeSeg(s.id);
  };
  // (from the far end back: what is left keeps its numbers along the curve)
  let at = id;
  for (let guard = 0; guard < 8; guard++) {
    const s = net.segs.get(at);
    if (!s) return;
    const spans = waterSpans(net.cubic(s));
    if (!spans.length) return;
    const sp = spans[spans.length - 1], L = cubicLength(net.cubic(s));
    const tb = sp.tb * L > L - 3 ? 1 : sp.tb, ta = sp.ta * L < 3 ? 0 : sp.ta;
    if (ta === 0 && tb === 1) { piece(s); return; }
    let wetId = s.id;
    if (tb < 1) { const pair = net.splitAt(s.id, tb); if (pair) wetId = pair[0]; }
    const w2 = net.segs.get(wetId)!;
    if (ta > 0) {
      const pair = net.splitAt(wetId, ta / tb);
      if (pair) { piece(net.segs.get(pair[1])!); at = pair[0]; continue; }
    }
    piece(w2);
    return;
  }
}

/** What a player is told about their own work (`energyShown` false: the bar is hidden, so no word of energy coming back). */
export function reconcileNote(n: OwnerNote, energyShown = true): string {
  const said: string[] = [];
  if (n.bridged) said.push(`${n.bridged === 1 ? 'a road of yours is now a bridge' : `${n.bridged} roads of yours are now bridges`}`);
  if (n.cutMetres) said.push(`${Math.round(n.cutMetres)} m of your road in the water was cut back to the shore`);
  if (n.buildings) said.push(`${n.buildings === 1 ? 'a building of yours in the water has gone' : `${n.buildings} buildings of yours in the water have gone`}`);
  if (n.zones) said.push(`${n.zones === 1 ? 'a stretch of your zoning in the water has gone' : `${n.zones} stretches of your zoning in the water have gone`}`);
  return `The survey of this land has come in: ${said.join(', ')}.${n.energy && energyShown ? ' The energy is back.' : ''}`;
}
