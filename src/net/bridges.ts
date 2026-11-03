import { smoothstep } from './geometry';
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
