import type { V2 } from '../net/geometry';
import type { RSeg } from '../net/network';
import type { Command } from '../online/commands';
import { mayClearBuilding, othersAlong, ownsBuilding, roadClearRefusal } from '../online/shared';
import { centreOf, type Building } from '../world/buildings';
import { INFLUENCE, SHARED_ROAD_LOCKED } from '../world/plots';
import type { World } from '../world/world';
import { LEVEL_H } from '../config';

/**
 * A box dragged with the bulldozer: what it lights and what goes when it is let go, worked out once by `boxBulldoze`
 * for both, so the two can't differ. Buildings by their middle; roads whole, both ends inside (not tunnels: those are
 * the bulldozer underground's). Whatever would only be refused is left out (and `refused` says why), so nothing is lit
 * that stays.
 */
export interface BoxBulldoze { buildings: Building[]; segs: RSeg[]; refused: string[] }

export interface BoxRules {
  /** The shared world: who is bulldozing (the server's rules, shared.ts); null elsewhere (single player, or the older online game: Plots). */
  shared: string | null;
  /** The shared world: why a metro keeps this player out at p, as the browser knows the metros (null: it doesn't). */
  lockedAt?: ((p: V2) => string | null) | null;
}

export const SOMEONE_ELSES = 'Someone else made that. In the shared world you bulldoze only your own work (and, signed in, a guest\'s).';

/** What the box (`inside`: is this point of the map, at this height, inside it as the screen shows it?) takes. */
export function boxBulldoze(w: World, inside: (p: V2, h: number) => boolean, rules: BoxRules): BoxBulldoze {
  const net = w.net, refused: string[] = [], ok = (e: string | null) => { if (e) refused.push(e); return !e; };
  const nodeIn = (id: number) => { const n = net.nodes.get(id); return !!n && inside(n, Math.max(0, n.level) * LEVEL_H); };
  const buildings = [...w.buildings.values()].filter((x) => inside(centreOf(x), 0));
  const segs = [...net.segs.values()].filter((s) => !s.tunnel && nodeIn(s.a) && nodeIn(s.b));
  const who = rules.shared;
  if (who !== null) {
    const others = othersAlong(w, who, segs.map((s) => s.id)), locked = rules.lockedAt ?? (() => null);
    return {
      buildings: buildings.filter((x) => ok(!mayClearBuilding(w, x, who) ? SOMEONE_ELSES : ownsBuilding(w, x, who) ? null : locked(centreOf(x)))),
      segs: segs.filter((s) => ok(roadClearRefusal(w, s, who, (own) => (own ? null : locked(net.pointAt(s, 0.5))), others))),
      refused,
    };
  }
  const owed = { influence: 0 }; // (downtown, each piece costs influence: lit only as many as can be paid for)
  return {
    buildings: buildings.filter((x) => ok(clearRefusal(w, centreOf(x), null, owed))),
    segs: segs.filter((s) => ok(clearRefusal(w, net.pointAt(s, 0.5), s, owed))),
    refused,
  };
}

/** Is this road one the land rules let its builder clear wherever it runs: their own highway or ramp (commands.ts)? */
export const ownHighway = (w: World, s: RSeg): boolean => !!w.plots && s.owner === w.plots.me && (s.type === 'highway' || s.type === 'ramp');

/**
 * Single player and the older online game (whose server is commands.ts): why the bulldozer may not clear what is at p
 * (a road `road`, or else a building) by the land rules, or null. Downtown's influence is only asked about (dry), with
 * what the pieces before it will cost (`owed`) taken off first; it is paid once everything has gone (payDowntown).
 */
function clearRefusal(w: World, p: V2, road: RSeg | null, owed: { influence: number }): string | null {
  const plots = w.plots;
  if (!plots) return null;
  if (road && ownHighway(w, road)) return null;
  const land = (road && plots.shared(p) ? SHARED_ROAD_LOCKED : null) ?? plots.landError(p);
  if (land) return land;
  const had = plots.influence;
  plots.influence = had - owed.influence;
  const fee = plots.downtownFee(p, true);
  plots.influence = had;
  if (!fee && plots.classOf(plots.at(p)) === 'core') owed.influence += INFLUENCE.downtownChange;
  return fee;
}

/** Single player: pay downtown's influence for what a box has cleared (boxBulldoze lit only what could be paid for). */
export function payDowntown(w: World, t: BoxBulldoze): void {
  const plots = w.plots;
  if (!plots) return;
  for (const x of t.buildings) plots.downtownFee(centreOf(x));
  for (const s of t.segs) if (!ownHighway(w, s)) plots.downtownFee(w.net.pointAt(s, 0.5));
}

/** Online: the command that takes this road of a box, all of it, named by its ends (shared.ts isWholeRoad). */
export function wholeRoadCommand(w: World, s: RSeg): Command {
  const net = w.net, a = net.nodes.get(s.a)!, b = net.nodes.get(s.b)!;
  return { t: 'bulldoze', p: net.pointAt(s, 0.5), whole: { a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, la: a.level, lb: b.level } };
}

/** Online: the commands a box sends, buildings first (by their middle), then each road whole. */
export function boxCommands(w: World, t: BoxBulldoze): Command[] {
  return [...t.buildings.map((x): Command => ({ t: 'bulldoze', p: centreOf(x) })), ...t.segs.map((s) => wholeRoadCommand(w, s))];
}
