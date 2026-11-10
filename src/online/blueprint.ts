import { blocked, centreOf, reattach, type Building } from '../world/buildings';
import type { World } from '../world/world';
import { setTerrain, terrainStamps, type Stamp } from '../world/water';
import { NetWatch, undoNet, type NetEdit } from '../net/netWatch';
import { pointsOf } from './windowEdit';
import { zoneable } from '../world/zoning';
import type { Command, Result } from './commands';
import { applyShared, blueprintPiece, keptInWay, mayClearBuilding, placeSize } from './shared';

/**
 * Blueprints in the shared world: a plan of roads, zoning and parks drafted without spending anything, then
 * built in one go once the energy bar holds its whole cost (shared.ts, blueprintCost).
 *
 * Placing one clears the ground first: buildings in the way of its roads and parks, and buildings left over on
 * the frontage it rezones (homes where it zones shops, say), are bulldozed. The shared world's rule still holds:
 * you bulldoze only your own work, so a blueprint over something another player made is refused, whole.
 *
 * The same code draws the preview in the browser (atomic: false, on a copy of the roads, every piece that
 * can't be built marked) and builds it on the server (atomic: all of it, or none of it).
 */
export interface BlueprintOutcome {
  result: Result;
  /** What stood there before and was bulldozed to make room. */
  doomed: Building[];
  /** The parks it made. */
  parks: Building[];
  /** The pieces that could not be built (their index in the blueprint), and why. */
  failed: { k: number; why: string }[];
}

/**
 * Build a blueprint for `who`, piece by piece in the order it was drawn. `atomic`: stop at the first piece
 * that can't be built and put everything back as it was. Does not commit: the caller does.
 */
export function applyBlueprint(w: World, items: Command[], who: string, opts: { now?: number; atomic?: boolean } = {}): BlueprintOutcome {
  const { now = Date.now(), atomic = true } = opts, net = w.net;
  const before = new Map(w.buildings), snap = atomic ? net.snapshot() : null;
  // (the ground as it was: a port on a shore road fills in its yard as it is placed, see World.place)
  const ground = atomic ? [...terrainStamps()] : null;
  // (and the roads round it watched, for the undo: built for real, a blueprint is one edit, taken back whole)
  let watch: NetWatch | null = null;
  if (atomic) {
    const ps = items.flatMap((it) => (it && typeof it === 'object' ? pointsOf(it) : [])).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)), M = 150;
    if (ps.length) watch = new NetWatch(net, [Math.min(...ps.map((p) => p.x)) - M, Math.min(...ps.map((p) => p.y)) - M, Math.max(...ps.map((p) => p.x)) + M, Math.max(...ps.map((p) => p.y)) + M]);
  }
  const failed: BlueprintOutcome['failed'] = [], parks: Building[] = [], rezoned = new Set<number>();
  let roads = 0, zones = 0;
  for (let k = 0; k < items.length; k++) {
    const it = items[k];
    const r = !blueprintPiece(it) ? { ok: false as const, text: 'A blueprint holds roads, zoning and parks.' } : it.t === 'place' ? placeClearing(w, it, who, now) : applyShared(w, it, who, now);
    if (!r.ok) {
      failed.push({ k, why: r.text });
      if (atomic) break;
      continue;
    }
    if (it.t === 'road') roads++;
    else if (it.t === 'zone') {
      zones++;
      const hit = w.net.nearestSeg(it.p, 30, zoneable);
      if (hit) rezoned.add(hit.seg.id);
    } else {
      const b = [...w.buildings.values()].pop();
      if (b && !before.has(b.id)) parks.push(b);
    }
  }
  if (atomic && failed.length) {
    net.restore(snap!);
    w.buildings.clear();
    for (const [id, b] of before) w.buildings.set(id, b);
    // (and the water back where a port placed before the piece that failed filled it in: it stayed land, on the server alone)
    if (terrainStamps().length !== ground!.length) setTerrain(ground!);
    const f = failed[0];
    return { result: { ok: false, text: `Piece ${f.k + 1} of ${items.length}: ${f.why} Nothing was built.` }, doomed: [], parks: [], failed };
  }
  // The frontage it rezoned: what stood there and doesn't fit the new zone makes way (yours only; anyone else's
  // waits for the developers to buy it out, as on any rezoned street).
  if (rezoned.size) {
    reattach(w.net, w.buildings.values());
    for (const b of [...w.buildings.values()]) if (b.access && rezoned.has(b.access.seg) && w.growth.misfit(b) && mayClearBuilding(w, b, who)) w.removeBuilding(b.id);
  }
  const doomed = [...before.values()].filter((b) => !w.buildings.has(b.id));
  const parts = [roads && `${roads} road${roads > 1 ? 's' : ''}`, zones && `${zones} stretch${zones > 1 ? 'es' : ''} zoned`, parks.length && `${parks.length} park${parks.length > 1 ? 's' : ''}`].filter(Boolean);
  const text = `Blueprint built: ${parts.join(', ')}.${doomed.length ? ` ${doomed.length} building${doomed.length > 1 ? 's' : ''} made way.` : ''}`;
  const undo = watch && ground ? undoBlueprint(w, watch.done(), [...w.buildings.values()].filter((b) => !before.has(b.id)), doomed, terrainStamps().slice(ground.length)) : undefined;
  return { result: { ok: true, text, undo }, doomed, parks, failed };
}

/**
 * Taking a blueprint back, all of it or none: its roads go and the roads it cut or rezoned are as they were, what it placed
 * goes (with the ground a port filled in), and what it cleared comes back. Refused whole once its roads have been changed or
 * built onto, or buildings have gone up along them. (Made out here, so that it holds only what it needs: not the copy of
 * every building the blueprint was built against.)
 */
function undoBlueprint(w: World, edit: NetEdit, placed: Building[], doomed: Building[], filled: readonly Stamp[]): () => string | null {
  const net = w.net;
  let top = 0;
  for (const id of w.buildings.keys()) if (id > top) top = id;
  return () => {
    const roads = new Set(edit.added.map((s) => s.id));
    for (const b of w.buildings.values()) if (b.id > top && b.access && roads.has(b.access.seg)) return 'Buildings have gone up along its roads since. Bulldoze what you want gone instead.';
    for (const [s] of edit.changed) if (net.segs.get(s.id) !== s && !edit.gone.includes(s)) return 'A road it changed has been changed since. Bulldoze what you want gone instead.';
    const err = undoNet(net, edit);
    if (err) return err;
    for (const b of placed) if (w.buildings.get(b.id) === b) w.buildings.delete(b.id);
    w.unfill(filled);
    for (const b of doomed) if (!blocked(net, b, w.buildings.values())) w.buildings.set(b.id, b);
    return null;
  };
}

/** A park, after bulldozing what of yours stands on its lot (anything else in the way, a road or water, still stops it). */
function placeClearing(w: World, cmd: Extract<Command, { t: 'place' }>, who: string, now: number): Result {
  if (cmd.kind !== 'park') return applyShared(w, cmd, who, now);
  const plan = w.planAt(cmd.kind, cmd.p, Number.isFinite(cmd.seed) ? Math.abs(cmd.seed! | 0) : undefined, true, placeSize(cmd) ?? 'medium');
  if (plan && !plan.ok && !blocked(w.net, plan.b, [])) {
    const c = centreOf(plan.b), reach = Math.hypot(plan.b.w, plan.b.d);
    const inWay = [...w.buildings.values()].filter((o) => Math.hypot(o.ox - c.x, o.oy - c.y) < reach + Math.hypot(o.w, o.d) && blocked(w.net, plan.b, [o]));
    if (inWay.some((o) => !mayClearBuilding(w, o, who))) return { ok: false, text: 'That park would go over a building someone else made.' };
    const kept = keptInWay(w, inWay, who);
    if (kept) return { ok: false, text: kept };
    for (const o of inWay) w.removeBuilding(o.id);
  }
  return applyShared(w, cmd, who, now);
}
