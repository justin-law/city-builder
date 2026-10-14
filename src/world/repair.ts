import { straight } from '../net/geometry';
import type { RSeg } from '../net/network';
import type { RoadTypeId } from '../net/roadTypes';
import { gradeSeparated, type World } from './world';

/** A straight length of road to put back: from (x0, y0) to (x1, y1), with the level at each end. */
export interface RoadPiece { type: RoadTypeId; lanes: number; from: [number, number]; to: [number, number]; l0: number; l1: number }

/**
 * Put lengths of road back into a world exactly as given (the server's back
 * office uses it to mend a shared road that has been lost). Nothing is charged
 * and nothing is knocked down. One-way roads run from `from` to `to`.
 * Returns the ids of the new segments.
 */
export function layPieces(w: World, pieces: RoadPiece[], remove: number[] = []): number[] {
  for (const id of remove) w.net.removeSeg(id);
  const ids: number[] = [];
  for (const p of pieces) {
    const noJunction = (o: RSeg) => gradeSeparated(p.type, o.type);
    ids.push(...w.net.addRoad(straight({ x: p.from[0], y: p.from[1] }, { x: p.to[0], y: p.to[1] }), p.type, p.l0, p.lanes, { levelEnd: p.l1, noJunction }));
  }
  w.commit();
  return ids;
}
