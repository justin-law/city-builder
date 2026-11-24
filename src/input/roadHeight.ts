import { MAX_LEVEL } from '../config';
import type { V2 } from '../net/geometry';
import type { RoadTypeId } from '../net/roadTypes';
import type { World } from '../world/world';

/**
 * The height a road is drawn at (Tools.level): -1 a tunnel, 0 the ground, 1 to MAX_LEVEL raised, as an overpass.
 * One height for the [ and ] keys and the shared world's Raise and Lower buttons (sharedShell.ts).
 */
export const MIN_LEVEL = -1;

/** The height's name, as the Raise / Lower buttons show it. */
export function heightLabel(level: number): string {
  return level < 0 ? 'Tunnel -1' : level === 0 ? 'Ground' : `Raised +${level}`;
}

/** One step up (+1) or down (-1), kept between a tunnel and the highest level. */
export const stepLevel = (level: number, d: 1 | -1): number => Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, level + d));

/**
 * The height of the road at p, to carry on level with it (null: no road there, or partway up a ramp). A tunnel
 * is -1. `highway`: a two-way highway in hand, which carries on from a highway's end. `level`: the height in hand,
 * which wins where roads at two heights cross. `type`: the road in hand, which takes no height from a road it may not
 * join (an ordinary road starting on a highway: see RoadNetwork.mayJoin).
 */
export function roadLevelAt(w: World, p: V2, highway: boolean, level: number, type?: RoadTypeId): number | null {
  const end = highway ? w.highwayEnd(p) : null;
  if (end ? w.net.tunnelNode(end.arrive) : !w.net.nearestSeg(p, 5, (s) => !s.tunnel) && w.net.nearestSeg(p, 5)?.seg.tunnel) return MIN_LEVEL;
  const on = end ? end.arrive.level : w.net.nearestNode(p, 14) || w.net.nearestSeg(p, 5) ? w.net.levelNear(p, Math.max(0, level), undefined, false, type) : null;
  if (on === null || Math.abs(on - Math.round(on)) > 0.05) return null;
  return Math.max(0, Math.min(MAX_LEVEL, Math.round(on)));
}

/**
 * The height to take on from the road a new one starts on (`found`: see roadLevelAt), or null to keep the one in hand.
 * A height chosen by hand stands, and so does a tunnel: its portal starts from a road on the ground.
 */
export function pickUpLevel(found: number | null, level: number, chosen: boolean): number | null {
  if (chosen || found === null || found === level || (level < 0 && found === 0)) return null;
  return found;
}

/** Is the underground view showing? While a road is drawn below ground, or `asked` for: the bulldozer underground, the map detail (render/underground.ts). */
export const undergroundViewOn = (tool: string, level: number, asked = false): boolean => asked || (tool === 'road' && level < 0);
