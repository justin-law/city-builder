import { foliageStamps } from '../world/foliage';
import { hillStamps } from '../world/hills';
import type { World } from '../world/world';

/**
 * A guest's work becoming an account's: a guest who signs in to an account (or makes a new one) from the menu brings what they
 * built along (server/front.ts). Everything in a world marked with a player's id is moved, from each guest to its account:
 * roads and the zoning of their sides, buildings, transit lines, districts, hills and planting, land and goals (the plot
 * rules). The account keeps its own of what can't be added together (goals, a plot town's influence and cash).
 *
 * `to` is every guest merged so far (guest id -> account id): a world asleep when a guest merged is put right as it wakes.
 */
export interface Merged { roads: number; zones: number; buildings: number; lines: number; districts: number; stamps: number; plots: number }

export const nothingMerged = (): Merged => ({ roads: 0, zones: 0, buildings: 0, lines: 0, districts: 0, stamps: 0, plots: 0 });
export const mergedCount = (m: Merged): number => m.roads + m.zones + m.buildings + m.lines + m.districts + m.stamps + m.plots;

export function mergeOwners(w: World, to: ReadonlyMap<string, string>): Merged {
  const out = nothingMerged();
  if (!to.size) return out;
  for (const s of w.net.segs.values()) {
    const o = s.owner && to.get(s.owner);
    if (o) { s.owner = o; out.roads++; }
    for (const k of ['l', 'r'] as const) {
      const by = s.zoneBy?.[k], z = by && to.get(by[0]);
      if (z) { by[0] = z; out.zones++; }
    }
  }
  for (const b of w.buildings.values()) {
    const o = b.owner && to.get(b.owner);
    if (o) { b.owner = o; out.buildings++; }
  }
  for (const r of w.routes) {
    const o = r.owner && to.get(r.owner);
    if (o) { r.owner = o; out.lines++; }
  }
  for (const d of w.districts.list) {
    const o = d.owner && to.get(d.owner);
    if (o) { d.owner = o; out.districts++; }
  }
  // (the stamps are the map's, kept by their modules: each says whose it is, for the per-player limits)
  for (const s of [...hillStamps(), ...foliageStamps()] as { by?: string }[]) {
    const o = s.by && to.get(s.by);
    if (o) { s.by = o; out.stamps++; }
  }
  const holders = new Set(w.plots?.owner.values());
  for (const [from, into] of to) {
    if (w.plots && holders.has(from)) out.plots += w.plots.rename(from, into, true);
    w.goals.merge(from, into);
  }
  return out;
}
