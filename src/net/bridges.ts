import { LEVEL_H } from '../config';
import { cubicLength, smoothstep, type V2 } from './geometry';
import type { RoadTypeId } from './roadTypes';

/** How a road crosses water. Stored on the segment that spans it (shore to shore plus approaches). */
export type BridgeStyle = 'beam' | 'arch' | 'truss' | 'suspension' | 'cablestay';
export type BridgeChoice = BridgeStyle | 'auto';

export interface BridgeInfo {
  name: string;
  /** Deck height above the water at mid-span, metres. */
  clearance: number;
  /** Construction cost per square metre of deck over water. */
  cost: number;
  blurb: string;
}

export const BRIDGES: Record<BridgeStyle, BridgeInfo> = {
  beam: { name: 'Concrete beam', clearance: 6, cost: 60, blurb: 'Cheap precast girders on piers. Nobody puts it on a postcard.' },
  arch: { name: 'Stone arch', clearance: 7, cost: 95, blurb: 'A row of masonry arches. Built to last 500 years, and to carry horses.' },
  truss: { name: 'Cast-iron truss', clearance: 8, cost: 105, blurb: 'Riveted iron lattice spans on stone piers. Very 1890s.' },
  suspension: { name: 'Suspension', clearance: 16, cost: 230, blurb: 'Two towers, two great cables, a very long span. The city gets a skyline.' },
  cablestay: { name: 'Cable-stayed', clearance: 13, cost: 175, blurb: 'Fans of cables from tall pylons. Every 2000s city wanted one.' },
};

export const BRIDGE_ORDER: BridgeChoice[] = ['auto', 'beam', 'arch', 'truss', 'suspension', 'cablestay'];

/** What an engineer would pick for this road type and water span. */
export function autoBridge(type: RoadTypeId, span: number): BridgeStyle {
  switch (type) {
    case 'street': return span < 150 ? 'arch' : 'truss';
    case 'avenue': return span < 90 ? 'arch' : span < 230 ? 'truss' : 'suspension';
    case 'stroad': return span < 200 ? 'beam' : 'cablestay';
    case 'highway': return span < 150 ? 'beam' : span < 280 ? 'cablestay' : 'suspension';
    default: return 'beam';
  }
}

/** Length of the climb from the bank up to the deck. */
export const approachLength = (style: BridgeStyle) => 14 + BRIDGES[style].clearance * 2.6;

/**
 * Extra height (metres) of a bridge deck above the road's own level at curve
 * parameter t: a ramp up from each bank, flat across the water.
 */
export function bridgeLift(style: BridgeStyle, base: number, t: number, len: number): number {
  const extra = BRIDGES[style].clearance - base;
  if (extra <= 0) return 0;
  const a = Math.min(0.45, approachLength(style) / Math.max(1, len));
  return extra * smoothstep(Math.min(1, t / a)) * smoothstep(Math.min(1, (1 - t) / a));
}

// ---- a bridge of several pieces

/*
 * A bridge is often several pieces: a long road is built piece by piece, and a road joining a bridge cuts it. They
 * are one deck, climbing only at the banks of the whole run: a road joining half way adapts to the deck, not the
 * other way round. A node's own level stays the road's level under the deck (as in a save), so nothing is stored.
 */

interface DeckPiece { id: number; a: number; b: number; c1: V2; c2: V2; type: string; bridge?: BridgeStyle; deck?: number; link?: boolean }
export interface DeckWays<S> { node(id: number): V2 & { level: number }; segsAt(id: number): readonly S[] }
export interface DeckRun { style: BridgeStyle; before: number; len: number; after: number }

/** The bridge this piece would carry on into at node n: of its own road if there is one, and the straightest of those. */
function nextPiece<S extends DeckPiece>(s: S, n: number, w: DeckWays<S>): S | null {
  const away = (o: S) => { const p = w.node(n), q = o.a === n ? o.c1 : o.c2, d = Math.hypot(q.x - p.x, q.y - p.y) || 1; return { x: (q.x - p.x) / d, y: (q.y - p.y) / d }; };
  const here = w.segsAt(n).filter((o) => o.id !== s.id && o.bridge && !o.link && (o.deck ?? 0) === (s.deck ?? 0));
  const same = here.filter((o) => o.type === s.type), from = away(s);
  let best: S | null = null, most = -0.5; // (a turn of over 120 degrees is not carrying on: a carriageway doubling back at its end, say)
  for (const o of same.length ? same : here.length === 1 ? here : []) {
    const d = away(o), on = -(from.x * d.x + from.y * d.y);
    if (on > most) { most = on; best = o; }
  }
  return best;
}

/** The piece that is one deck with this one at node n, if any: each must be the other's way on (a branch off a deck isn't). */
function carriesOn<S extends DeckPiece>(s: S, n: number, w: DeckWays<S>): S | null {
  if (!s.bridge || s.link) return null;
  const o = nextPiece(s, n, w);
  return o && nextPiece(o, n, w)?.id === s.id ? o : null;
}

const pieceLength = <S extends DeckPiece>(s: S, w: DeckWays<S>) => cubicLength({ p0: w.node(s.a), p1: s.c1, p2: s.c2, p3: w.node(s.b) });

/** A bridge piece's place in its run: how much deck is before and after it, and the style of the tallest piece (its height is the run's). */
export function deckRun<S extends DeckPiece>(s: S, w: DeckWays<S>): DeckRun {
  const seen = new Set([s.id]);
  let style = s.bridge!;
  const walk = (start: number) => {
    let at = s, n = start, gone = 0;
    for (let o = carriesOn(at, n, w); o && !seen.has(o.id); o = carriesOn(at, n, w)) {
      seen.add(o.id);
      if (BRIDGES[o.bridge!].clearance > BRIDGES[style].clearance) style = o.bridge!;
      gone += pieceLength(o, w);
      n = o.a === n ? o.b : o.a;
      at = o;
    }
    return gone;
  };
  const before = walk(s.a), after = walk(s.b);
  return { style, before, len: pieceLength(s, w), after };
}

/** The deck's height (metres) above a level `base` at curve parameter t of the piece, as bridgeLift has it for the whole run. */
export function runLift(r: DeckRun, base: number, t: number): number {
  const total = r.before + r.len + r.after;
  return bridgeLift(r.style, base, (r.before + t * r.len) / Math.max(1, total), total);
}

/** The levels a road's two ends are at: its nodes', raised at a node where a deck passes through that this road is not part of. */
export function deckEnd<S extends DeckPiece>(s: S, n: number, w: DeckWays<S>): number {
  const level = w.node(n).level, at = w.segsAt(n);
  // (the usual case, and worth keeping quick: no bridge goes through here, as that takes two pieces of it)
  let bridges = 0;
  for (let i = 0; i < at.length; i++) if (at[i].bridge) bridges++;
  if (bridges < 2 || carriesOn(s, n, w)) return level; // (its own deck: the lift is added along it)
  let most = 0;
  for (const o of at) {
    if (o.id === s.id || !carriesOn(o, n, w)) continue;
    most = Math.max(most, runLift(deckRun(o, w), (level - (o.deck ?? 0)) * LEVEL_H, o.a === n ? 0 : 1));
  }
  return level + most / LEVEL_H;
}

// ---- tunnels

/** Depth of a tunnel's road below ground, and the portal clearance (where the bore starts). */
export const TUNNEL_DEPTH = 9;
export const PORTAL_H = 6.5;
/** Length of each portal ramp (cutting) down to full depth. */
export const TUNNEL_RAMP = 90;
/** Boring cost per square metre of road. */
export const TUNNEL_COST = 210;

/**
 * How far below its own level a tunnel's road is at curve parameter t (negative metres). It climbs to a portal at
 * an end that comes up into daylight (`portalA`, `portalB`), and stays down at one that carries on as more tunnel.
 */
export function tunnelDip(t: number, len: number, portalA = true, portalB = true): number {
  const a = Math.min(portalA && portalB ? 0.45 : 0.9, TUNNEL_RAMP / Math.max(1, len));
  return -TUNNEL_DEPTH * (portalA ? smoothstep(Math.min(1, t / a)) : 1) * (portalB ? smoothstep(Math.min(1, (1 - t) / a)) : 1);
}

/**
 * Does a tunnel come up at a node with these roads at it? Only where it meets a road in daylight: not where it
 * carries on as more tunnel, and not at an open end, which stays down until a road on the ground is drawn from it.
 */
export function tunnelPortal(segs: readonly { tunnel?: boolean }[]): boolean {
  return segs.some((o) => !o.tunnel);
}
